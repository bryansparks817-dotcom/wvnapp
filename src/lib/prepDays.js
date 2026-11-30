// Pick a day (Bryan, 2026-11-30): the chef looks back at any day's prep lists
// and how the day went, or builds Prep's list for a day ahead.
//
// Every station's shift is kept under its date (storage.js saveShift → the
// "thePass.day.v1.<date>.<station>" keys). A day ahead is a plan: recipes and
// grams the chef wants made that day. When Prep builds its list that day, the
// plan goes in with the line's closes (planIntoPrep).
import { applyShortages } from "./shortage";
import { prepTime } from "./prepTime";

// How far ahead the chef can plan.
export const PLAN_DAYS_AHEAD = 14;

export function dateKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function parseDate(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key, n) {
  const d = parseDate(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

// "HH:MM" on a given date, as ms.
export function dateAt(key, hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  const d = parseDate(key);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

// Where a row on a list came from, for the tag the chef sees.
export function sourceOf(row, isPrep) {
  if (row.extra) return "CHEF ADDED";
  if (row.planG) return "CHEF PLANNED";
  if (row.askedG && row.addedG) return "LINE + COOK";
  if (row.askedG) return "LINE NEEDED";
  if (row.addedG) return "COOK ADDED";
  return isPrep ? "LINE NEEDED" : "UNDER PAR";
}

// How one station's day went, from its saved shift.
//   items: every row on the list, done or not, and why it was there
//   handsOn / total: the plan's hands-on and start-to-finish minutes
//   startedAt: clock-in (Prep), else when gather finished, else the count
//   finishedAt: the last item ticked, when every item got done
//   vsDueMin: minutes after (+) or before (−) the deadline
export function daySummary({ shift, isPrep, recipesById, dueHHMM }) {
  const skip = shift.skip ?? {};
  const toPrep = shift.askPrep ?? {};
  const active = (shift.prep ?? []).filter((p) => !skip[p.id] && !toPrep[p.id]);
  const rows = applyShortages(active, shift.short).filter((r) => r.makeG > 0);
  const time = prepTime(rows, recipesById);
  const metaOf = (id) => shift.meta?.[`p:${id}`] ?? null;
  const items = (shift.prep ?? []).map((p) => {
    const m = metaOf(p.id);
    return {
      id: p.id,
      name: p.name,
      makeG: Math.round(rows.find((r) => r.id === p.id)?.makeG ?? p.makeG ?? 0),
      done: Boolean(shift.done?.[`p:${p.id}`]),
      doneAt: m?.at ?? null,
      doneBy: m?.by ?? null,
      skipped: Boolean(skip[p.id]),
      bumped: shift.bumped?.[p.id] ?? null,
      toPrep: Boolean(toPrep[p.id]),
      source: sourceOf(p, isPrep),
    };
  });
  // Bumped to tomorrow, skipped by the chef or sent to Prep: not this list's work.
  const onList = items.filter((i) => !i.skipped && !i.bumped && !i.toPrep && i.makeG > 0);
  const doneItems = onList.filter((i) => i.done);
  const doneTimes = doneItems.map((i) => i.doneAt).filter(Boolean);
  const complete = onList.length > 0 && doneItems.length === onList.length;
  const finishedAt = complete && doneTimes.length ? Math.max(...doneTimes) : null;
  const lastAt = doneTimes.length ? Math.max(...doneTimes) : null;
  const startedAt = shift.startedAt ?? shift.gatherDoneAt ?? shift.confirmedAt ?? null;
  const startWord = shift.startedAt || shift.gatherDoneAt ? "started" : "list built";
  const dueAt = dueHHMM ? dateAt(shift.date, dueHHMM) : null;
  const collect = shift.collect ?? [];
  const cooks = new Set([shift.confirmedBy, shift.startedBy, ...Object.values(shift.meta ?? {}).map((m) => m?.by)].filter(Boolean));
  return {
    date: shift.date,
    items,
    listed: onList.length,
    doneCount: doneItems.length,
    madeG: doneItems.reduce((n, i) => n + i.makeG, 0),
    leftG: onList.filter((i) => !i.done).reduce((n, i) => n + i.makeG, 0),
    handsOn: time.handsOn,
    total: time.total,
    // Hands-on time of the items that got done (the plan's minutes).
    handsOnDone: doneItems.reduce((n, i) => n + itemHandsOn(i.id, rows, recipesById), 0),
    startedAt,
    startWord,
    finishedAt,
    lastAt,
    workedMin: startedAt && (finishedAt ?? lastAt) ? Math.round(((finishedAt ?? lastAt) - startedAt) / 60000) : null,
    dueAt,
    vsDueMin: finishedAt && dueAt ? Math.round((finishedAt - dueAt) / 60000) : null,
    collect: { total: collect.length, done: collect.filter((c) => shift.done?.[`c:${c.id}`]).length },
    cooks: [...cooks],
    closedAt: shift.closedAt ?? null,
    open: !shift.closedAt,
  };
}

const itemHandsOn = (id, rows, recipesById) => {
  const row = rows.find((r) => r.id === id);
  return row ? prepTime([row], recipesById).handsOn : 0;
};

// An older day saved only in the close history (thePass.history.v1), before
// days were kept whole.
export function historySummary(record) {
  const items = (record.items ?? []).map((i) => ({
    id: i.id, name: i.name, makeG: i.makeG, done: i.done, doneAt: i.doneAt, doneBy: null, handsOn: i.handsOn ?? 0,
    skipped: false, bumped: null, toPrep: false, source: i.extra ? "CHEF ADDED" : "",
  }));
  const skipped = (record.skipped ?? []).length;
  const done = items.filter((i) => i.done);
  return {
    date: record.date,
    items,
    listed: items.length,
    doneCount: done.length,
    madeG: done.reduce((n, i) => n + i.makeG, 0),
    leftG: items.filter((i) => !i.done).reduce((n, i) => n + i.makeG, 0),
    handsOn: items.reduce((n, i) => n + i.handsOn, 0),
    handsOnDone: done.reduce((n, i) => n + i.handsOn, 0),
    total: record.plannedEnd ?? null,
    startedAt: record.gatherDoneAt,
    finishedAt: record.complete ? Math.max(...done.map((i) => i.doneAt).filter(Boolean), 0) || null : null,
    workedMin: record.actualEnd ?? null,
    dueAt: null,
    vsDueMin: null,
    behindMin: record.behindMin,
    collect: null,
    cooks: record.cook ? [record.cook] : [],
    closedAt: record.closedAt,
    open: false,
    skippedCount: skipped,
    fromHistory: true,
  };
}

// Puts the chef's plan for today into Prep's list. A recipe the line already
// needs is made to whichever is more, the line's need or the plan (the plan is
// "make at least this much"), so building the list twice never doubles it.
export function planIntoPrep(prep, plan, by) {
  let rows = prep;
  for (const p of plan?.items ?? []) {
    if (!(p.grams > 0)) continue;
    const has = rows.find((r) => r.id === p.id);
    rows = has
      ? rows.map((r) => (r.id === p.id ? { ...r, makeG: Math.max(r.makeG, p.grams), planG: p.grams } : r))
      : [...rows, { id: p.id, recipeId: p.recipeId, name: p.name, makeG: p.grams, toss: [], planG: p.grams, plannedBy: plan.by ?? by ?? null }];
  }
  return rows;
}
