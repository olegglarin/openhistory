import type { ActivityEpisode, TimelineState } from "@shared/contracts";
import { loadActivityEvents } from "./activity-event-file";
import { segmentActivityEvents } from "./episode-segmenter";
import { InferenceService } from "./openai-service";
import { publicInferenceErrorMessage, reportInferenceFailure } from "./openai-error";
import { createLogger } from "./logger";

const log = createLogger("timeline");
import { isItemScopedInferenceError } from "./inference/errors";
import type { ActivityPrivacyOptions } from "./privacy-policy";
import { TimelineStore } from "./timeline-store";

const MIN_EPISODE_WINDOW_MS = 8 * 60 * 1_000;
const ACTIVE_EPISODE_GRACE_MS = 60 * 1_000;
const MAX_EPISODES_PER_REQUEST = 8;

export class TimelineCoordinator {
  private summarizing = false;
  private lastError?: string;

  constructor(
    private readonly dataDirectory: string,
    private readonly store: TimelineStore,
    private readonly inference: InferenceService,
    private readonly privacyOptions: () => ActivityPrivacyOptions = () => ({})
  ) {}

  getState(now = Date.now()): TimelineState {
    const episodes = this.loadEpisodes();
    const episodeById = new Map(episodes.map((episode) => [episode.id, episode]));
    return {
      items: this.store.loadAll().filter((item) => {
        const episode = episodeById.get(item.id);
        return Boolean(episode && sameIds(item.sourceEventIds, episode.events.map((event) => event.id)));
      }),
      pendingEpisodeCount: this.pendingEpisodes(now).length,
      summarizing: this.summarizing,
      ...(this.lastError ? { lastError: this.lastError } : {})
    };
  }

  async summarizePending(onStateChange?: (state: TimelineState) => void): Promise<TimelineState> {
    if (this.summarizing) return this.getState();

    this.summarizing = true;
    this.lastError = undefined;
    const startedAt = Date.now();
    onStateChange?.(this.getState());

    try {
      if (!this.inference.configured) throw new Error(this.inference.unavailableMessage);
      // Newest first: recent activity must reach the timeline before the
      // older catch-up backlog is digested (pendingEpisodes is chronological).
      const pending = this.pendingEpisodes().slice(-MAX_EPISODES_PER_REQUEST);
      log.info("summarizing pending episodes", {
        pending: pending.length,
        provider: this.inference.provider,
        model: this.inference.model
      });
      let itemError: unknown;
      let succeeded = 0;      for (const episode of pending) {
        try {
          this.store.save(await this.inference.summarizeEpisode(episode, this.privacyOptions()));
          succeeded += 1;
          onStateChange?.(this.getState());
        } catch (error) {
          if (!isItemScopedInferenceError(error)) throw error;
          itemError = error;
          reportInferenceFailure(error, `Timeline summarization (episode ${episode.id})`, this.inference.provider);
        }
      }
      if (itemError) {
        this.lastError = publicInferenceErrorMessage(
          itemError,
          "Timeline summarization",
          this.inference.provider
        );
      }
      log.info("summary cycle finished", {
        attempted: pending.length,
        succeeded,
        failed: pending.length - succeeded,
        elapsedMs: Date.now() - startedAt,
        stillPending: this.pendingEpisodes().length
      });
    } catch (error) {
      this.lastError = publicInferenceErrorMessage(error, "Timeline summarization", this.inference.provider);
      reportInferenceFailure(error, "Timeline summarization", this.inference.provider);
      log.warn("summary cycle aborted", { elapsedMs: Date.now() - startedAt, stillPending: this.pendingEpisodes().length });
    } finally {
      this.summarizing = false;
    }

    const state = this.getState();
    onStateChange?.(state);
    return state;
  }

  private pendingEpisodes(now = Date.now()): ActivityEpisode[] {
    const items = new Map(this.store.loadAll().map((item) => [item.id, item]));
    const episodes = this.loadEpisodes();
    return episodes.filter((episode, index) => {
      const stored = items.get(episode.id);
      if (stored && sameIds(stored.sourceEventIds, episode.events.map((event) => event.id))) return false;
      const isNotNewest = index < episodes.length - 1;
      const minimumWindowElapsed = now - Date.parse(episode.startTime) >= MIN_EPISODE_WINDOW_MS;
      const hasGoneQuiet = now - Date.parse(episode.endTime) >= ACTIVE_EPISODE_GRACE_MS;
      const endedAtSleep = ["screen_slept", "session_locked"].includes(
        episode.events.at(-1)?.kind ?? ""
      );
      return minimumWindowElapsed && (isNotNewest || hasGoneQuiet || endedAtSleep);
    });
  }

  private loadEpisodes(): ActivityEpisode[] {
    const privacyOptions = this.privacyOptions();
    return segmentActivityEvents(
      loadActivityEvents(this.dataDirectory, undefined, privacyOptions),
      privacyOptions
    );
  }
}

function sameIds(left: string[] | undefined, right: string[]): boolean {
  return Boolean(left && left.length === right.length && left.every((id, index) => id === right[index]));
}
