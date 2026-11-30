import { useEffect, useMemo, useState } from "react";
import { getStations } from "../data/stations";
import { holdsBackup } from "../lib/backupStock";
import { prepStation } from "../lib/prepAsk";
import { withTaskRecipes } from "../lib/prepTasks";
import { batchGrams } from "../lib/recipeScale";
import { prepTime } from "../lib/prepTime";
import { formatMinutes } from "../lib/format";
import { formatG } from "../lib/inventory";
import { onRemoteChange } from "../lib/sync";
import { loadChefSettings, loadCovers, loadDay, loadDayIndex, loadHistory, loadPrepPlan, loadStaff, savePrepPlan, isDayKey } from "../lib/storage";
import { PLAN_DAYS_AHEAD, addDays, dateAt, daySummary, historySummary, parseDate } from "../lib/prepDays";
import RecipePicker from "../linecook/RecipePicker";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const hhmm = (date, s) => clock(dateAt(date, s));
// 15,000 g reads as 15 kg on a tile.
const weight = (g) => (g >= 1000 ? `${(g / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} kg` : formatG(g));
const mins = (m) => (m == null ? "—" : formatMinutes(Math.max(0, Math.round(m))));

function dayName(date, today) {
  const d = parseDate(date);
  const rel = date === today ? "Today" : date === addDays(today, -1) ? "Yesterday" : date === addDays(today, 1) ? "Tomorrow" : DAYS[d.getDay()];
  return { rel, full: `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}` };
}

// Chef › Crew › Pick a day (Bryan, 2026-11-30). Any day back: each station's
// list, what got done, hands-on time and finish against the deadline. Today
// and up to two weeks ahead: build Prep's list for that day.
export default function PrepDays({ today, recipesById, ingredients, by }) {
  const [date, setDate] = useState(today);
  const [version, setVersion] = useState(0);
  useEffect(() => onRemoteChange((keys) => {
    if (keys.some((k) => isDayKey(k) || k.startsWith("thePass.shift.v1") || k === "thePass.history.v1")) setVersion((v) => v + 1);
  }), []);
  const index = useMemo(() => (version >= 0 ? loadDayIndex() : {}), [version]);
  const last = addDays(today, PLAN_DAYS_AHEAD);
  const go = (n) => setDate((d) => (addDays(d, n) > last ? last : addDays(d, n)));
  const name = dayName(date, today);
  const covers = loadCovers()[`${date}:dinner`];
  // A week of chips around the picked day; a dot marks days with a list or a plan.
  const strip = Array.from({ length: 7 }, (_, k) => addDays(date, k - 3));

  return (
    <div className="days">
      <section className="days__picker" aria-label="Pick a day">
        <div className="pass__sectionhead">
          <button type="button" className="days__arrow" aria-label="Day before" onClick={() => go(-1)}>‹</button>
          <span className="days__title">
            <span className="pass__countlabel">{name.rel.toUpperCase()}</span>
            <strong>{name.full}</strong>
          </span>
          <button type="button" className="days__arrow" aria-label="Day after" disabled={date >= last} onClick={() => go(1)}>›</button>
        </div>
        <div className="days__strip">
          {strip.map((d) => {
            const dt = parseDate(d);
            const has = index[d];
            return (
              <button key={d} type="button" disabled={d > last}
                className={`days__chip${d === date ? " is-on" : ""}${d === today ? " is-today" : ""}`}
                aria-pressed={d === date} onClick={() => setDate(d)}>
                <span>{DAYS[dt.getDay()].slice(0, 3).toUpperCase()}</span>
                <strong>{dt.getDate()}</strong>
                <i className={has?.day ? "is-day" : has?.plan ? "is-plan" : ""} aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <div className="days__jump">
          <input className="pass__input" type="date" aria-label="Go to a date" value={date} max={last}
            onChange={(e) => e.target.value && setDate(e.target.value > last ? last : e.target.value)} />
          {date !== today && <button type="button" className="pass__ghost" onClick={() => setDate(today)}>Today</button>}
        </div>
        <p className="pass__hint">
          {covers != null ? `${Number(covers).toLocaleString()} guests booked. ` : ""}
          Back as far as the app has lists · ahead up to {PLAN_DAYS_AHEAD} days.
        </p>
      </section>
      {date <= today && <DayReport key={`r${date}${version}`} date={date} today={today} recipesById={recipesById} />}
      {date >= today && <PlanDay key={`p${date}${version}`} date={date} today={today} recipesById={recipesById} ingredients={ingredients} by={by} />}
    </div>
  );
}

// One past day (or today so far): every station that had a list.
function DayReport({ date, today, recipesById }) {
  const stations = getStations();
  const recipes = useMemo(() => withTaskRecipes(recipesById, stations), [recipesById, stations]);
  const settings = loadChefSettings();
  const staff = loadStaff();
  const nameOf = (i) => staff.find((p) => p.initials === i)?.name ?? i;
  const shifts = loadDay(date);
  const history = loadHistory().filter((r) => r.date === date);
  const cards = [...stations]
    .sort((a, b) => Number(holdsBackup(b)) - Number(holdsBackup(a)))
    .map((st) => {
      const isPrep = holdsBackup(st);
      const shift = shifts[st.id];
      if (shift) return { st, isPrep, s: daySummary({ shift, isPrep, recipesById: recipes, dueHHMM: isPrep ? settings.prepDueAt : settings.readyAt }) };
      const rec = history.filter((r) => r.stationId === st.id).sort((a, b) => b.closedAt - a.closedAt)[0];
      return rec ? { st, isPrep, s: historySummary(rec) } : null;
    })
    .filter(Boolean);

  if (!cards.length) {
    return (
      <section>
        <div className="pass__sectionhead"><h2>{date === today ? "Today so far" : "That day"}</h2></div>
        <p className="pass__empty">{date === today ? "No station has built a list yet today." : "No lists saved for this day. Days are kept from the day this update went in; before that only closed shifts were saved."}</p>
      </section>
    );
  }
  const all = cards.map((c) => c.s);
  const sum = (k) => all.reduce((n, s) => n + (s[k] ?? 0), 0);
  return (
    <>
      <section>
        <div className="pass__sectionhead"><h2>{date === today ? "Today so far" : "The day"}</h2></div>
        <div className="chef__tiles">
          <div className="chef__tile"><span className="pass__countlabel">ITEMS DONE</span><span className="chef__big">{sum("doneCount")}/{sum("listed")}</span><span className="chef__delta">{cards.length} station{cards.length === 1 ? "" : "s"}</span></div>
          <div className="chef__tile"><span className="pass__countlabel">HANDS-ON DONE</span><span className="chef__big">{mins(sum("handsOnDone"))}</span><span className="chef__delta">of {mins(sum("handsOn"))} planned</span></div>
          <div className="chef__tile"><span className="pass__countlabel">MADE</span><span className="chef__big">{weight(sum("madeG"))}</span><span className="chef__delta">{sum("leftG") > 0 ? `${weight(sum("leftG"))} not made` : "nothing left"}</span></div>
        </div>
      </section>
      {cards.map(({ st, isPrep, s }) => <StationDay key={st.id} st={st} isPrep={isPrep} s={s} date={date} today={today} nameOf={nameOf} settings={settings} />)}
    </>
  );
}

function StationDay({ st, isPrep, s, date, today, nameOf, settings }) {
  const due = isPrep ? settings.prepDueAt : settings.readyAt;
  const dueWord = isPrep ? "prep due" : "ready by";
  let verdict;
  let tone = "";
  if (s.finishedAt) {
    if (s.vsDueMin == null) verdict = `ALL DONE ${clock(s.finishedAt)}`;
    else if (s.vsDueMin <= 0) { verdict = `ALL DONE ${clock(s.finishedAt)} · ${mins(-s.vsDueMin)} EARLY`; tone = " is-good"; }
    else { verdict = `ALL DONE ${clock(s.finishedAt)} · ${mins(s.vsDueMin)} LATE`; tone = " is-late"; }
  } else if (s.listed === 0) verdict = "NOTHING TO PREP";
  else if (date === today && s.open) verdict = `${s.listed - s.doneCount} TO GO`;
  else { verdict = `${s.listed - s.doneCount} NOT DONE`; tone = " is-late"; }
  const notDone = s.items.filter((i) => !i.done && !i.skipped && !i.toPrep && i.makeG > 0);
  return (
    <section className="days__station">
      <div className="pass__sectionhead">
        <h2>{st.name}</h2>
        <span className={`days__verdict${tone}`}>{verdict}</span>
      </div>
      <p className="pass__rowsub">
        {s.cooks.length ? s.cooks.map(nameOf).join(", ") : "No cook recorded"}
        {s.startedAt ? ` · ${s.startWord ?? "started"} ${clock(s.startedAt)}` : ""}
        {s.workedMin != null ? ` · ${mins(s.workedMin)} to ${s.finishedAt ? "finish" : "last check-off"}` : ""}
        {s.dueAt ? ` · ${dueWord} ${hhmm(date, due)}` : ""}
        {s.behindMin != null && s.behindMin > 0 ? ` · ${s.behindMin} min behind plan` : ""}
      </p>
      <div className="chef__tiles">
        <div className="chef__tile"><span className="pass__countlabel">ITEMS</span><span className="chef__big">{s.doneCount}/{s.listed}</span></div>
        <div className="chef__tile"><span className="pass__countlabel">HANDS-ON</span><span className="chef__big">{mins(s.handsOnDone)}</span><span className="chef__delta">of {mins(s.handsOn)} planned</span></div>
        {s.collect?.total > 0
          ? <div className="chef__tile"><span className="pass__countlabel">COLLECT</span><span className="chef__big">{s.collect.done}/{s.collect.total}</span><span className="chef__delta">{weight(s.madeG)} made</span></div>
          : <div className="chef__tile"><span className="pass__countlabel">MADE</span><span className="chef__big">{weight(s.madeG)}</span>{s.leftG > 0 && <span className="chef__delta">{weight(s.leftG)} not made</span>}</div>}
      </div>
      <details className="days__items" open={isPrep || notDone.length > 0}>
        <summary className="pass__countlabel">THE LIST · {s.items.length} ITEM{s.items.length === 1 ? "" : "S"}</summary>
        <ul className="chef__table days__list">
          {s.items.map((i) => (
            <li key={i.id} className={i.done ? "is-done" : i.skipped || i.bumped || i.toPrep ? "is-off" : ""}>
              <span className="pass__rowtext">
                <span className="pass__rowname">{i.done ? "✓ " : ""}{i.name}</span>
                <span className="pass__rowsub">
                  {[
                    i.source,
                    i.done ? `done ${i.doneAt ? clock(i.doneAt) : ""}${i.doneBy ? ` · ${i.doneBy}` : ""}` : null,
                    i.skipped && !i.bumped ? "skipped by chef" : null,
                    i.bumped ? `bumped to tomorrow for ${i.bumped.for}` : null,
                    i.toPrep ? "sent to Prep" : null,
                    !i.done && !i.skipped && !i.bumped && !i.toPrep && i.makeG > 0 ? "NOT DONE" : null,
                  ].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className="pass__mono">{formatG(i.makeG)}</span>
            </li>
          ))}
        </ul>
      </details>
      {s.fromHistory && <p className="pass__hint">From the close history: fewer details than days saved from now on.</p>}
    </section>
  );
}

// Prep's list for a day ahead (or today, until Prep builds it).
function PlanDay({ date, today, recipesById, ingredients, by }) {
  const stations = getStations();
  const prep = prepStation(stations);
  const recipes = withTaskRecipes(recipesById, stations);
  const [plan, setPlan] = useState(() => loadPrepPlan(date));
  const [picked, setPicked] = useState([]);
  const [adding, setAdding] = useState(false);
  const settings = loadChefSettings();
  if (!prep) return <section><p className="pass__empty">No Prep station is set up, so there’s no prep list to plan.</p></section>;
  const todayShift = date === today ? loadDay(date)[prep.id] : null;
  if (todayShift?.confirmedAt) {
    return (
      <section>
        <div className="pass__sectionhead"><h2>Plan Prep’s list</h2></div>
        <p className="pass__hint">Prep already built today’s list. To add to it now, use + ADD AN ITEM on Prep’s card in Crew.</p>
      </section>
    );
  }

  const itemsById = new Map(prep.items.map((i) => [i.id, i]));
  const batchFor = (item) => {
    const r = item.recipeId ? recipes.get(item.recipeId) : null;
    return r ? Math.round(batchGrams(r, recipes, ingredients).grams || r.yieldGrams || 1000) : 1000;
  };
  const write = (items) => {
    const next = { ...plan, items, by, at: Date.now() };
    setPlan(next);
    savePrepPlan(date, next);
  };
  const setGrams = (id, g) => write(plan.items.map((p) => (p.id === id ? { ...p, grams: Math.max(0, Math.round(g) || 0) } : p)));
  const remove = (id) => write(plan.items.filter((p) => p.id !== id));
  const add = (list) => {
    let items = plan.items;
    for (const it of list) {
      const b = batchFor(it);
      items = items.some((p) => p.id === it.id)
        ? items.map((p) => (p.id === it.id ? { ...p, grams: p.grams + b } : p))
        : [...items, { id: it.id, recipeId: it.recipeId ?? null, name: it.name, grams: b }];
    }
    write(items);
    setPicked([]);
    setAdding(false);
  };

  // Bumped to tomorrow the day before: offer them for this day.
  const dayBefore = loadDay(addDays(date, -1))[prep.id];
  const bumped = Object.entries(dayBefore?.bumped ?? {})
    .filter(([id]) => !dayBefore.done?.[`p:${id}`] && !plan.items.some((p) => p.id === id) && itemsById.has(id))
    .map(([id, b]) => ({ ...itemsById.get(id), why: `bumped for ${b.for}’s ${b.item}` }));

  const rows = plan.items.filter((p) => p.grams > 0).map((p) => ({ id: p.id, recipeId: p.recipeId, name: p.name, makeG: p.grams, toss: [] }));
  const time = prepTime(rows, recipes);
  const startAt = dateAt(date, settings.prepStartAt ?? "09:00");
  const dueAt = dateAt(date, settings.prepDueAt);
  const doneBy = startAt + time.total * 60000;
  const name = dayName(date, today);

  return (
    <section className="days__plan">
      <div className="pass__sectionhead">
        <h2>Plan Prep’s list · {name.rel}</h2>
        <span className="pass__mono pass__amber">{plan.items.length}</span>
      </div>
      <p className="pass__hint">These go on Prep’s list when they build it that morning, with whatever the line closed short on. If the line needs the same recipe, Prep makes whichever amount is more.</p>
      {rows.length > 0 && (
        <div className="chef__tiles">
          <div className="chef__tile"><span className="pass__countlabel">HANDS-ON</span><span className="chef__big">{mins(time.handsOn)}</span><span className="chef__delta">{time.count} item{time.count === 1 ? "" : "s"}</span></div>
          <div className="chef__tile"><span className="pass__countlabel">START TO FINISH</span><span className="chef__big">{mins(time.total)}</span>{time.longest && <span className="chef__delta">longest: {time.longest.name}</span>}</div>
          <div className="chef__tile"><span className="pass__countlabel">DONE BY</span><span className={`chef__big days__clock${doneBy > dueAt ? " days__late" : ""}`}>{clock(doneBy)}</span><span className="chef__delta">from {hhmm(date, settings.prepStartAt ?? "09:00")} · due {hhmm(date, settings.prepDueAt)}</span></div>
        </div>
      )}
      {rows.length > 0 && <p className="pass__hint">Only the plan: the line’s closes the night before add to it.{time.tomorrow.length ? ` Rests overnight: ${time.tomorrow.map((t) => t.name).join(", ")}.` : ""}</p>}
      {plan.items.length === 0 && <p className="pass__empty">Nothing planned for this day yet.</p>}
      <ul className="pass__list">
        {plan.items.map((p) => {
          const b = itemsById.has(p.id) ? batchFor(itemsById.get(p.id)) : 1000;
          return (
            <li key={p.id} className="days__planrow">
              <span className="pass__rowtext">
                <span className="pass__rowname">{p.name}</span>
                <span className="pass__rowsub">{b > 0 ? `${(p.grams / b).toFixed(p.grams % b ? 1 : 0)} batch${p.grams === b ? "" : "es"} · 1 batch = ${formatG(b)}` : ""}</span>
              </span>
              <span className="days__grams">
                <button type="button" aria-label={`One batch less ${p.name}`} onClick={() => (p.grams - b <= 0 ? remove(p.id) : setGrams(p.id, p.grams - b))}>−</button>
                <input className="pass__input" type="number" inputMode="numeric" min="0" step="50" aria-label={`${p.name} grams`} value={p.grams} onChange={(e) => setGrams(p.id, Number(e.target.value))} />
                <span className="pass__muted">g</span>
                <button type="button" aria-label={`One batch more ${p.name}`} onClick={() => setGrams(p.id, p.grams + b)}>+</button>
                <button type="button" aria-label={`Take ${p.name} off`} onClick={() => remove(p.id)}>✕</button>
              </span>
            </li>
          );
        })}
      </ul>
      {bumped.length > 0 && (
        <div className="pass__note">
          <span className="pass__countlabel">BUMPED FROM THE DAY BEFORE</span>
          {bumped.map((i) => (
            <p key={i.id} className="days__bumped">
              <span>{i.name} <span className="pass__muted">· {i.why}</span></span>
              <button type="button" className="pass__add" onClick={() => add([i])}>+ ADD</button>
            </p>
          ))}
        </div>
      )}
      {adding ? (
        <div className="pass__note">
          <RecipePicker items={prep.items} picked={picked} onChange={setPicked} />
          <div className="days__jump">
            <button type="button" className="pass__cta" disabled={!picked.length} onClick={() => add(picked)}>ADD {picked.length || ""} TO {name.rel.toUpperCase()}</button>
            <button type="button" className="pass__ghost" onClick={() => { setPicked([]); setAdding(false); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <button type="button" className="pass__add" onClick={() => setAdding(true)}>+ ADD RECIPES TO {name.rel.toUpperCase()}</button>
      )}
    </section>
  );
}
