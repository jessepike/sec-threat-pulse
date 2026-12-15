import type { EventsRunResult } from "./events-run";

/**
 * Should the scheduled run expire the public "stp" cache?
 *
 * Expiring it makes the next visit to every page read the database again. Visits arrive at any
 * time, so each expiry keeps waking a database that would otherwise sleep between runs. That burned
 * the Neon free plan's monthly compute hours by Dec 15, 2026. Expire only when the public record
 * changed: an event was created, updated, hidden or retitled, or evidence was attached to one.
 * When the events sync failed, fall back to the old test (any new observation), so a broken sync
 * never hides new data.
 */
export function publicDataChanged(sources: { observationsNew: number }[], events: EventsRunResult | null): boolean {
  if (events?.ok) {
    return events.created + events.updated + events.eventsHidden + events.observationsAttached + events.titlesRefreshed > 0;
  }
  return sources.some((s) => s.observationsNew > 0);
}
