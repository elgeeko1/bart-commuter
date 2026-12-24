// SPDX-FileCopyrightText: 2026 Jeff C. Jensen
// SPDX-License-Identifier: BSD-3-Clause

// The one trip of a commute that the shipped script shows: outbound from 2 AM until 1 PM BART time, then return.

import { expect, test } from "bun:test";
import { directPlan, naturalSize, runScript, symbols, texts } from "../support/harness.js";
import { assertClean } from "../support/assertions.js";
import {
  BROKEN_FEED,
  ETD_DOWN,
  ETD_EMBR_WOAK,
  ETD_EMBR_WOAK_LIST,
  FIXTURES,
  MIN,
  NOW,
  ON_TIME,
  etdRequests,
  failedSources,
  gtfsRtRequests,
  scheduleRequests,
  transferStep,
} from "../support/engine.js";

const OUTBOUND = "West Oakland to Embarcadero";
const RETURN = "Embarcadero to West Oakland";
const HOME_FAMILIES = ["small", "medium", "large", "extraLarge"];

// the captured evening with the settings of the shipped script
const runShipped = (opts) => runScript({ now: NOW, fixtures: FIXTURES, ...opts });

// a run at any time, from a timetable of trains both ways 10, 30, 50 and 70 minutes away
function runAt(now, opts) {
  const times = [10, 30, 50, 70].map((m) => now + m * MIN);
  const depart = {
    "WOAK-EMBR": directPlan(1, "WOAK", "EMBR", times, 7),
    "EMBR-WOAK": directPlan(2, "EMBR", "WOAK", times, 7),
  };
  return runScript({ now, fixtures: { ...BROKEN_FEED, depart }, ...ETD_DOWN, ...opts });
}

// each element with its style, apart from the text, times and line colors that differ between boards
const layoutOf = (node) => ({
  kind: node.kind,
  font: node.font,
  size: node.size ?? node.imageSize,
  vertical: node.vertical,
  spacer: node.kind === "spacer" ? node.value : undefined,
  children: node.children.map(layoutOf),
});

test("a commute shows its return trip from 1 PM until 2 AM and its outbound trip otherwise", async () => {
  for (const [time, now, trip] of [
    ["12:59 AM", Date.UTC(2026, 10, 5, 8, 59), RETURN],
    ["1:59 AM", Date.UTC(2026, 10, 5, 9, 59), RETURN],
    ["2:00 AM", Date.UTC(2026, 10, 5, 10, 0), OUTBOUND],
    ["8:00 AM", Date.UTC(2026, 10, 5, 16, 0), OUTBOUND],
    ["12:59 PM", Date.UTC(2026, 10, 5, 20, 59), OUTBOUND],
    ["1:00 PM", Date.UTC(2026, 10, 5, 21, 0), RETURN],
    ["11:59 PM", Date.UTC(2026, 10, 6, 7, 59), RETURN],
    // daylight time
    ["12:59 PM PDT", Date.UTC(2026, 6, 7, 19, 59), OUTBOUND],
    ["1:00 PM PDT", Date.UTC(2026, 6, 7, 20, 0), RETURN],
    ["1:59 AM PDT", Date.UTC(2026, 6, 7, 8, 59), RETURN],
    ["2:00 AM PDT", Date.UTC(2026, 6, 7, 9, 0), OUTBOUND],
  ]) {
    const [from, to] = trip.split(" to ");
    const spoken = await runAt(now, { mode: "shortcuts" });
    assertClean(spoken);
    expect(spoken.output.startsWith(`${trip} scheduled in 10 minutes`), `${time} ${spoken.output}`).toEqual(true);
    expect(spoken.output.split(" to ").length, `${time} trips spoken`).toEqual(2);
    const medium = await runAt(now, { family: "medium" });
    assertClean(medium);
    expect(texts(medium.widget).slice(0, 2), `${time} medium`).toEqual([from, `to ${to}`]);
    expect(texts(medium.widget), `${time} other trip`).not.toContain(to);
  }
});

test("every widget family shows one trip of a commute", async () => {
  const expected = {
    small: ["Embarcadero", " \u2192 West Oakland", "11:11 PM", "11:22pm", "11:31pm"],
    medium: ETD_EMBR_WOAK,
    large: ETD_EMBR_WOAK_LIST,
    extraLarge: ETD_EMBR_WOAK_LIST,
    accessoryRectangular: ["BART", "Embarcadero", " \u2192 West Oakland", "(B) ", "11:11 PM", "  (Y) 11:22pm"],
    accessoryCircular: ["EMBR", "11:11 PM", "to WOAK"],
    accessoryInline: ["EMBR\u2192 11:11 PM"],
  };
  for (const [family, want] of Object.entries(expected)) {
    const r = await runShipped({ family });
    assertClean(r);
    expect(texts(r.widget), family).toEqual(want);
  }
});

test("a commute is laid out as one station is, with its destination added", async () => {
  // rows holding only the destination of the commute, or that text within the heading row
  const withoutDestination = (node) => {
    const children = node.children
      .filter((c) => !(c.kind === "text" && /^( \u2192 |to )/.test(c.value)))
      .filter((c) => !(c.kind === "stack" && c.children.length === 1 && /^to /.test(c.children[0].value)))
      .map(withoutDestination);
    return Object.assign(Object.create(Object.getPrototypeOf(node)), node, { children });
  };
  // both boards have three later trains or more, so the same rows; the station lists as many as fit
  for (const family of ["small", "medium"]) {
    const commute = await runShipped({ family });
    const station = await runShipped({ family, params: { widget: "embr" } });
    assertClean(commute);
    assertClean(station);
    const heading = (widget) => symbols(widget).concat(texts(widget)[0]);
    expect(heading(commute.widget), `${family} heading`).toEqual(heading(station.widget));
    const [a, b] = [commute.widget, station.widget].map((w) => layoutOf(withoutDestination(w)));
    // the heading size alone depends on the length of the station names
    const unsized = (layout) => JSON.stringify(layout).replace(/boldSystemFont\(\d+\)/g, "heading");
    expect(unsized(a), family).toEqual(unsized(b));
  }
});

test("a trip with a transfer fits the one-station layout", async () => {
  for (const family of HOME_FAMILIES) {
    const r = await transferStep(0, ON_TIME).run({ family, bothTrips: false });
    assertClean(r);
    expect(texts(r.widget).slice(0, 1), family).toEqual(["Rockridge"]);
    expect(texts(r.widget), family).toContain("MacArthur");
    expect(texts(r.widget).filter((t) => /^\d+:\d\d [AP]M$/.test(t)).length, `${family} departures`).toEqual(1);
    const errors = [];
    naturalSize(r.widget, errors);
    expect(errors, `${family} measurement`).toEqual([]);
  }
});

test("a commute requests only the trip it shows", async () => {
  const r = await runShipped({ family: "medium" });
  assertClean(r);
  expect(
    etdRequests(r).map((u) => /orig=(\w+)/.exec(u)[1]),
    "ETD",
  ).toEqual(["EMBR"]);
  expect(
    scheduleRequests(r).map((u) => /orig=(\w+)&dest=(\w+)/.exec(u).slice(1, 3)),
    "plans",
  ).toEqual([["EMBR", "WOAK"]]);
  expect(gtfsRtRequests(r).length, "GTFS-RT").toEqual(1);
  expect(failedSources(r), "failed sources").toEqual([]);
});

test("Siri and the in-app preview give the trip the widgets show", async () => {
  const siri = await runShipped({ mode: "siri" });
  assertClean(siri);
  expect(siri.spoken, "spoken").toEqual("Embarcadero to West Oakland in 1 minute, next 12 and 21.");
  expect(siri.output, "output").toEqual(siri.spoken);
  const app = await runShipped({ mode: "app" });
  assertClean(app);
  expect(texts(app.presented), "preview").toEqual(ETD_EMBR_WOAK);
});

test("one station shows its trains at any time of day", async () => {
  for (const now of [Date.UTC(2026, 10, 5, 16, 0), Date.UTC(2026, 10, 5, 21, 0)]) {
    const r = await runScript({ now, fixtures: FIXTURES, family: "accessoryInline", params: { widget: "embr" } });
    expect(texts(r.widget)[0].startsWith("EMBR\u2192 "), String(now)).toEqual(true);
  }
});
