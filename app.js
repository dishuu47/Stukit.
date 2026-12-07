"use strict";

const STORAGE_KEY = window.stukitAccess.scope ? `stukit.v1.${window.stukitAccess.scope}` : "studyspace.v1";
const MINUTE = 60_000;
const root = document.documentElement;
const sidebar = document.querySelector("#sidebar");
const topbar = document.querySelector("#topbar");
const main = document.querySelector("#main-content");
const dialog = document.querySelector("#dialog");
const toast = document.querySelector("#toast");

const pages = [
  ["overview", "Overview", "layout-grid"],
  ["tasks", "My tasks", "list-todo"],
  ["progress", "Progress", "chart-no-axes-column-increasing"],
  ["history", "History", "history"],
];
const colors = {
  lavender: "Lavender", mint: "Mint", peach: "Rose", blue: "Blue", gold: "Honey", slate: "Slate",
};
const themes = { lavender: "Lavender", mint: "Mint", peach: "Peach", midnight: "Midnight" };
const backgrounds = { wash: "Soft gradient", dots: "Dotted", solid: "Solid" };
const initialSubjects = [
  ["accountancy", "Accountancy", "lavender", "calculator", ["Review journal entries", "Practice ledger questions"]],
  ["business", "Business Studies", "mint", "briefcase-business", ["Read principles of management", "Create a chapter summary"]],
  ["english", "English", "peach", "book-open", ["Read the next chapter", "Practice a writing prompt"]],
  ["economics", "Economics", "blue", "chart-no-axes-combined", ["Review demand and supply", "Practice drawing graphs"]],
  ["mathematics", "Mathematics", "gold", "calculator", []],
  ["science", "Science", "mint", "flask-conical", []],
  ["social-science", "Social Science", "blue", "globe-2", []],
  ["computer-science", "Computer Science", "lavender", "laptop", []],
];
const subjectCatalog = [
  ["Core subjects", "book-open", "lavender", ["Mathematics", "English", "Science", "Social Science", "General Knowledge", "Logical Reasoning"]],
  ["Sciences and technology", "flask-conical", "mint", ["Physics", "Chemistry", "Biology", "Environmental Science", "Computer Science", "Information Technology", "Engineering", "Statistics"]],
  ["Commerce", "briefcase-business", "gold", ["Accountancy", "Business Studies", "Economics", "Entrepreneurship", "Finance", "Marketing"]],
  ["Humanities and social sciences", "globe-2", "blue", ["History", "Geography", "Civics", "Political Science", "Sociology", "Psychology", "Philosophy", "Law"]],
  ["Languages", "languages", "peach", ["Hindi", "Sanskrit", "Urdu", "Bengali", "Tamil", "Telugu", "Marathi", "Gujarati", "Kannada", "Malayalam", "Punjabi", "Odia", "French", "Spanish", "German", "Arabic", "Mandarin", "Japanese"]],
  ["Arts, health, and practical subjects", "palette", "slate", ["Visual Arts", "Music", "Drama", "Design", "Physical Education", "Home Science", "Health Education", "Agriculture"]],
];

function uid() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function initialState() {
  return {
    subjects: initialSubjects.map(([id, name, color, iconName]) => ({ id, name, color, icon: iconName })),
    tasks: initialSubjects.flatMap(([subjectId, , , , titles]) => titles.map(title => ({
      id: uid(), subjectId, title, due: "", completionId: null,
    }))),
    activity: [],
    settings: { theme: "lavender", background: "wash", motion: true, minutes: 25 },
    timer: { id: null, mode: "focus", minutes: 25, subjectId: "", carried: 0, startedAt: null },
  };
}

function readState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

let state = readState() ?? initialState();
let period = "week";
let periodOffset = 0;
let metric = "time";
let historyType = "all";
let historySubject = "all";
let taskFilter = "all";
let toastTimeout;
let lastRenderedDay = "";
let unsavedChanges = false;

function writeState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    unsavedChanges = false;
    return true;
  } catch {
    unsavedChanges = true;
    showToast("Your browser could not save this change. Keep this tab open to retain it for now.");
    return false;
  }
}

function mutate(change, message) {
  if (!unsavedChanges) state = readState() ?? state;
  if (change(state) === false) return;
  const saved = writeState();
  render();
  if (saved && message) showToast(message);
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove("visible"), 2800);
}

function esc(value = "") {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function icon(name) {
  return `<i data-lucide="${name}" aria-hidden="true"></i>`;
}

function refreshIcons() {
  window.lucide.createIcons();
}

function route() {
  const [name, subjectId] = location.hash.slice(1).split("/");
  if (name === "subjects") {
    const subject = state.subjects.find(item => item.id === subjectId);
    if (subject) return { name: "subject", title: subject.name, subject };
  }
  const page = pages.find(([key]) => key === name) ?? pages[0];
  return { name: page[0], title: page[1] };
}

function dateKey(value = Date.now()) {
  const date = new Date(value);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function dayStart(value = Date.now()) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function plusDays(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function getRange(kind, offset = 0) {
  const today = dayStart();
  if (kind === "month") {
    return {
      start: new Date(today.getFullYear(), today.getMonth() + offset, 1),
      end: new Date(today.getFullYear(), today.getMonth() + offset + 1, 1),
    };
  }
  const start = plusDays(today, -((today.getDay() + 6) % 7) + offset * 7);
  return { start, end: plusDays(start, 7) };
}

const shortDayFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const fullDateFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });
const monthFormat = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const periodDateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const clockFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const historyDateFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });

function rangeLabel(range, kind) {
  if (kind === "month") return monthFormat.format(range.start);
  return periodDateFormat.formatRange(range.start, plusDays(range.end, -1));
}

function duration(ms) {
  const seconds = Math.floor(ms / 1000);
  if (seconds > 0 && seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ""}` : `${minutes}m`;
}

function runningElapsed(timer, now = Date.now()) {
  return timer.carried + (timer.startedAt === null ? 0 : Math.max(0, now - timer.startedAt));
}

function clockText(timer) {
  const elapsed = runningElapsed(timer);
  const seconds = timer.mode === "focus"
    ? Math.max(0, Math.ceil((timer.minutes * MINUTE - elapsed) / 1000))
    : Math.floor(elapsed / 1000);
  const pad = value => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  return hours
    ? `${hours}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`
    : `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}

function recordsIn(range) {
  return state.activity.filter(entry => entry.at >= range.start.getTime() && entry.at < range.end.getTime());
}

function summarize(records) {
  let tasks = 0;
  let sessions = 0;
  let time = 0;
  for (const entry of records) {
    if (entry.type === "task") {
      tasks++;
    } else {
      sessions++;
      time += entry.elapsed;
    }
  }
  return { tasks, sessions, time };
}

function activeStreak() {
  const active = new Set(state.activity.map(entry => dateKey(entry.at)));
  let cursor = dayStart();
  if (!active.has(dateKey(cursor))) cursor = plusDays(cursor, -1);
  let count = 0;
  while (active.has(dateKey(cursor))) {
    count++;
    cursor = plusDays(cursor, -1);
  }
  return count;
}

function button(label, iconName, action, options = {}) {
  const { classes = "", id = "", title = "", disabled = false } = options;
  return `<button type="button" class="button ${classes}" data-action="${action}"${id ? ` data-id="${esc(id)}"` : ""}
    ${title ? ` title="${esc(title)}"` : ""} ${disabled ? "disabled" : ""}>${iconName ? icon(iconName) : ""}${label}</button>`;
}

function iconButton(label, iconName, action, options = {}) {
  const { classes = "", id = "", disabled = false } = options;
  return `<button type="button" class="icon-button ${classes}" data-action="${action}"${id ? ` data-id="${esc(id)}"` : ""}
    aria-label="${esc(label)}" title="${esc(label)}" ${disabled ? "disabled" : ""}>${icon(iconName)}</button>`;
}

function pageHeader(title, subtitle, action = "") {
  return `<div class="page-header"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>${action}</div>`;
}

function renderSidebar(current) {
  sidebar.innerHTML = `
    <a class="brand" href="#overview" aria-label="Stukit overview">
      <span class="brand-mark">${icon("book-open")}</span><span class="brand-text">Stu<span>kit</span></span>
    </a>
    <nav aria-label="Main navigation">
      <div class="nav-section">
        <div class="nav-label">Workspace</div>
        <div class="nav-list">
          ${pages.map(([name, title, iconName]) => `
            <a class="nav-row" href="#${name}" ${current.name === name ? 'aria-current="page"' : ""}>
              ${icon(iconName)}<span>${title}</span>
            </a>`).join("")}
        </div>
      </div>
      <div class="nav-section">
        <div class="subject-nav"><div class="nav-label">My subjects</div>
        ${iconButton("Add subject", "plus", "add-subject", { classes: "ghost" })}</div>
        <div class="nav-list">
          ${state.subjects.map(subject => `
            <a class="nav-row subject-nav-link subject-${subject.color}" href="#subjects/${esc(subject.id)}"
              ${current.subject?.id === subject.id ? 'aria-current="page"' : ""}>
              <span class="subject-dot"></span><span>${esc(subject.name)}</span>
            </a>`).join("")}
        </div>
      </div>
    </nav>
    <div class="sidebar-foot">
      <button type="button" class="nav-row" data-membership="show">${icon("crown")} Subscription</button>
      <button type="button" class="nav-row" data-action="appearance" aria-label="Customize appearance">${icon("palette")} Customize</button>
      <p class="storage-note">${icon("shield-check")} Saved on this browser</p>
    </div>`;
}

function renderTopbar(current) {
  const timer = state.timer;
  topbar.innerHTML = `
    <div class="crumbs">
      ${iconButton("Open navigation", "menu", "open-menu", { classes: "mobile-menu" })}
      <span class="crumb-root">My workspace</span>
      <span class="crumb-arrow">${icon("chevron-right")}</span>
      <span class="current">${esc(current.title)}</span>
    </div>
    <div class="top-actions">
      ${timer.id ? `<button class="button top-timer" type="button" data-action="show-timer" aria-label="Go to study timer">${icon("timer")}<span data-clock>${clockText(timer)}</span></button>`
        : button("Study timer", "timer", "show-timer", { classes: "top-timer mobile-timer" })}
      <span class="date-label">${icon("calendar-days")}<time datetime="${dateKey()}">${fullDateFormat.format(new Date())}</time></span>
    </div>`;
}

function stat(label, value, iconName, color = "") {
  return `<div class="stat surface"><span class="stat-icon ${color}">${icon(iconName)}</span>
    <div><strong>${esc(value)}</strong><p>${label}</p></div></div>`;
}

function taskRow(task) {
  const due = task.due ? shortDayFormat.format(new Date(`${task.due}T00:00:00`)) : "";
  const overdue = task.due && task.due < dateKey() && !task.completionId;
  return `<li class="task-row">
    <label><input id="task-${esc(task.id)}" data-task="${esc(task.id)}" type="checkbox" ${task.completionId ? "checked" : ""}>
      <span class="task-name"><span class="task-title">${esc(task.title)}</span>
      ${due ? `<time class="task-due ${overdue ? "overdue" : ""}" datetime="${task.due}">Due ${esc(due)}</time>` : ""}</span>
    </label>
    ${iconButton(`Edit ${task.title}`, "pencil", "edit-task", { id: task.id, classes: "ghost" })}
  </li>`;
}

function subjectCard(subject, filter = "all") {
  const tasks = state.tasks.filter(task => task.subjectId === subject.id);
  const done = tasks.filter(task => task.completionId).length;
  const visible = tasks.filter(task => filter === "all" || (filter === "done" ? task.completionId : !task.completionId));
  return `<article class="subject-card surface subject-${subject.color}">
    <div class="subject-card-header">
      <span class="square-icon">${icon(subject.icon)}</span>
      <div class="subject-title"><h3>${esc(subject.name)}</h3><p>${done} of ${tasks.length} complete</p></div>
      ${iconButton(`Edit ${subject.name}`, "ellipsis", "edit-subject", { id: subject.id, classes: "ghost" })}
    </div>
    <div class="subject-track" role="progressbar" aria-label="${esc(subject.name)} task completion" aria-valuenow="${done}"
      aria-valuemin="0" aria-valuemax="${Math.max(1, tasks.length)}"><span style="width:${tasks.length ? done / tasks.length * 100 : 0}%"></span></div>
    ${visible.length ? `<ul class="task-list">${visible.map(taskRow).join("")}</ul>`
      : `<p class="empty-tasks">${filter === "all" ? "No tasks yet." : "No tasks match this filter."}</p>`}
    ${button("Add task", "plus", "add-task", { id: subject.id, classes: "text-button add-task-link" })}
  </article>`;
}

function segmented(label, action, options, active, disabled = false) {
  return `<div class="segmented" role="group" aria-label="${label}">
    ${options.map(([value, name]) => `<button type="button" id="${action}-${value}" data-action="${action}" data-id="${value}"
      aria-pressed="${value === active}" ${disabled ? "disabled" : ""}>${name}</button>`).join("")}
  </div>`;
}

function subjectOptions(selected) {
  return state.subjects.map(subject =>
    `<option value="${esc(subject.id)}" ${subject.id === selected ? "selected" : ""}>${esc(subject.name)}</option>`
  ).join("");
}

function selectWrap(options, attributes) {
  return `<div class="select-wrap"><select class="field" ${attributes}>${options}</select>${icon("chevron-down")}</div>`;
}

function timerWidget() {
  const timer = state.timer;
  const running = timer.startedAt !== null;
  return `<section class="timer surface" id="study-timer" aria-labelledby="timer-heading">
    <div class="widget-heading">
      <span class="square-icon">${icon("timer")}</span>
      <h2 id="timer-heading" class="heading-copy" tabindex="-1">Study timer</h2>
      ${iconButton("Timer settings", "settings-2", "timer-settings", { classes: "ghost" })}
    </div>
    ${segmented("Timer mode", "timer-mode", [["focus", "Focus timer"], ["stopwatch", "Stopwatch"]], timer.mode, Boolean(timer.id))}
    <div class="clock" id="clock">
      <div class="clock-inner"><div class="clock-time" data-clock>${clockText(timer)}</div>
        <span class="clock-status">${running ? "In session" : timer.id ? "Paused" : "Ready to study"}</span></div>
    </div>
    ${selectWrap(`<option value="" ${timer.subjectId ? "" : "selected"}>General study</option>${subjectOptions(timer.subjectId)}`,
      'aria-label="Study session subject" id="timer-subject"')}
    <div class="timer-controls">
      ${button(running ? "Pause" : timer.id ? "Resume" : "Start session", running ? "pause" : "play", "toggle-timer", { classes: "primary" })}
      ${timer.id ? button("Save", "check", "save-session", { classes: "save-session", disabled: runningElapsed(timer) < 1000 }) : ""}
      ${iconButton("Reset timer", "rotate-ccw", "reset-timer", { disabled: !timer.id })}
    </div>
    <p class="timer-hint">${timer.mode === "focus" ? "Saves automatically when time is up." : "Save anytime to log your study time."}</p>
  </section>`;
}

function chart(range, records, displayMetric, kind, compact = false) {
  const byDay = new Map();
  for (const entry of records) {
    const key = dateKey(entry.at);
    const value = displayMetric === "time" ? (entry.type === "session" ? entry.elapsed : 0)
      : (entry.type === "task" ? 1 : 0);
    byDay.set(key, (byDay.get(key) ?? 0) + value);
  }

  const days = [];
  for (let cursor = range.start; cursor < range.end; cursor = plusDays(cursor, 1)) {
    days.push({ date: cursor, key: dateKey(cursor), value: byDay.get(dateKey(cursor)) ?? 0 });
  }
  const max = Math.max(1, ...days.map(day => day.value));
  const today = dateKey();
  return `<div class="bar-chart" style="--columns:${days.length}">
    ${days.map(({ date, key, value }) => {
      const height = value ? Math.max(6, value / max * 100) : 4;
      const label = kind === "week" ? weekdayFormat.format(date).slice(0, compact ? 1 : 3)
        : (date.getDate() === 1 || date.getDate() % 5 === 0 ? date.getDate() : "");
      const valueLabel = displayMetric === "time" ? duration(value) : `${value} completed`;
      const dayLabel = `${fullDateFormat.format(date)}, ${valueLabel}`;
      return `<div class="bar-column ${key === today ? "today" : ""}" title="${esc(dayLabel)}" aria-label="${esc(dayLabel)}" role="img">
        <div class="bar-track"><span class="bar-fill ${value ? "" : "zero"}" style="--bar-height:${height}%"></span></div>
        <span class="bar-label" aria-hidden="true">${label}</span>
      </div>`;
    }).join("")}
  </div>`;
}

function dashboard() {
  const range = getRange("week");
  const records = recordsIn(range);
  const totals = summarize(records);
  const streak = activeStreak();
  const openTasks = state.tasks.filter(task => !task.completionId).length;
  return `
    ${pageHeader("Study dashboard", "Plan your tasks, find your focus, and track your progress.")}
    <div class="dashboard">
      <div class="main-column">
        <section class="hero" aria-labelledby="hero-title">
          <div class="hero-content">
            <div class="hero-kicker">${icon("sparkles")} ${openTasks} ${openTasks === 1 ? "task" : "tasks"} to do</div>
            <h2 id="hero-title">Plan your next<br>study task.</h2>
            <p>Add an assignment or a topic to review.</p>
            ${button("Add a task", "plus", "add-task")}
          </div>
          <div class="hero-orbit" aria-hidden="true"></div>
          <div class="hero-sparkle sparkle-one" aria-hidden="true">${icon("sparkle")}</div>
          <div class="hero-sparkle sparkle-two" aria-hidden="true">${icon("sparkles")}</div>
          <img class="hero-art" src="assets/study-illustration.webp" alt="">
        </section>
        <section class="stats" aria-label="Progress at a glance">
          ${stat("Tasks done this week", totals.tasks, "circle-check", "green")}
          ${stat("Study time this week", duration(totals.time), "clock-3")}
          ${stat("Current streak", `${streak} ${streak === 1 ? "day" : "days"}`, "flame", "peach")}
        </section>
        <section aria-labelledby="subject-heading">
          <div class="section-head">
            <div><h2 id="subject-heading">Subject checklists</h2><p>Tick off a task when you finish it.</p></div>
            ${button("Add subject", "plus", "add-subject")}
          </div>
          ${state.subjects.length ? `<div class="subject-grid">${state.subjects.map(subject => subjectCard(subject)).join("")}</div>`
            : empty("folder", "No subjects yet", "Add a subject to start your first checklist.")}
        </section>
      </div>
      <aside class="right-column" aria-label="Study timer and activity">
        ${timerWidget()}
        <section class="activity surface" aria-labelledby="activity-heading">
          <div class="section-head"><div><h2 id="activity-heading">Weekly activity</h2>
            <p>${shortDayFormat.formatRange(range.start, plusDays(range.end, -1))}</p></div>
            <span class="square-icon">${icon("chart-no-axes-column-increasing")}</span>
          </div>
          <div class="activity-total">${duration(totals.time)}</div><p class="activity-total-label">Time studied this week</p>
          ${chart(range, records, "time", "week", true)}
          <a class="button text-button" href="#progress">View progress ${icon("arrow-right")}</a>
        </section>
      </aside>
    </div>`;
}

function empty(iconName, title, message) {
  return `<div class="empty-state surface"><span class="square-icon">${icon(iconName)}</span><h2>${title}</h2><p>${message}</p></div>`;
}

function tasksPage(subject) {
  const subjects = subject ? [subject] : state.subjects;
  return `
    ${pageHeader(subject?.name ?? "My tasks",
      subject ? "Manage this subject’s checklist." : "Organize your work by subject and check it off as you go.",
      button("Add task", "plus", "add-task", { id: subject?.id, classes: "primary" }))}
    <div class="board-controls">
      ${segmented("Filter tasks", "task-filter", [["all", "All tasks"], ["open", "To do"], ["done", "Completed"]], taskFilter)}
      ${subject ? button("Edit subject", "pencil", "edit-subject", { id: subject.id }) : button("Add subject", "plus", "add-subject")}
    </div>
    ${subjects.length ? `<div class="subject-grid full-board ${subject ? "single" : ""}">
      ${subjects.map(item => subjectCard(item, taskFilter)).join("")}</div>`
      : empty("folder", "No subjects yet", "Add a subject to start your first checklist.")}`;
}

function subjectName(entry) {
  return state.subjects.find(subject => subject.id === entry.subjectId)?.name ?? entry.subjectName;
}

function breakdown(records) {
  const bySubject = new Map(state.subjects.map(subject => [subject.id, { name: subject.name, color: subject.color, entries: [] }]));
  for (const entry of records) {
    if (!bySubject.has(entry.subjectId)) {
      bySubject.set(entry.subjectId, { name: entry.subjectName, color: entry.color, entries: [] });
    }
    bySubject.get(entry.subjectId).entries.push(entry);
  }
  if (!bySubject.size) return '<p class="empty-tasks">Add a subject or log a study session to see a breakdown.</p>';

  return Array.from(bySubject.values()).map(subject => {
    const totals = summarize(subject.entries);
    return `<div class="breakdown-row subject-${subject.color}">
      <span class="subject-dot"></span><span>${esc(subject.name)}</span>
      <strong>${totals.tasks} ${totals.tasks === 1 ? "task" : "tasks"} · ${duration(totals.time)}</strong>
    </div>`;
  }).join("");
}

function progressPage() {
  const range = getRange(period, periodOffset);
  const records = recordsIn(range);
  const totals = summarize(records);
  return `
    ${pageHeader("Progress", "See your completed tasks and study time by week or month.")}
    <div class="progress-controls">
      ${segmented("Progress period", "select-period", [["week", "Weekly"], ["month", "Monthly"]], period)}
      <div class="period-nav">
        ${iconButton("Previous period", "chevron-left", "previous-period")}
        <strong>${esc(rangeLabel(range, period))}</strong>
        ${iconButton("Next period", "chevron-right", "next-period", { disabled: periodOffset >= 0 })}
      </div>
    </div>
    <div class="stats progress-summaries">
      ${stat("Tasks completed", totals.tasks, "circle-check", "green")}
      ${stat("Total study time", duration(totals.time), "clock-3")}
      ${stat("Study sessions", totals.sessions, "timer", "peach")}
    </div>
    <div class="progress-grid">
      <section class="chart-panel surface">
        <div class="section-head"><div><h2>Daily activity</h2><p>${metric === "time" ? "Time studied per day" : "Tasks completed per day"}</p></div>
          ${segmented("Chart metric", "select-metric", [["time", "Study time"], ["tasks", "Tasks"]], metric)}</div>
        ${chart(range, records, metric, period)}
      </section>
      <section class="breakdown surface"><h2>By subject</h2>${breakdown(records)}</section>
    </div>`;
}

function historyRecords() {
  return state.activity.filter(entry =>
    (historyType === "all" || entry.type === historyType) && (historySubject === "all" || entry.subjectId === historySubject)
  ).sort((left, right) => right.at - left.at);
}

function historyPage() {
  const records = historyRecords();
  const groups = new Map();
  for (const entry of records) {
    const key = dateKey(entry.at);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const filters = new Map(state.subjects.map(subject => [subject.id, subject.name]));
  for (const entry of state.activity) {
    if (!filters.has(entry.subjectId)) filters.set(entry.subjectId, entry.subjectName);
  }
  const subjectFilter = `<option value="all">All subjects</option>` + Array.from(filters, ([id, name]) =>
    `<option value="${esc(id)}" ${id === historySubject ? "selected" : ""}>${esc(name)}</option>`).join("");
  return `
    ${pageHeader("Activity history", "A dated record of your completed tasks and saved study sessions.",
      button("Export CSV", "download", "export", { disabled: !records.length }))}
    <div class="history-controls">
      ${segmented("Activity type", "history-type", [["all", "All activity"], ["task", "Tasks"], ["session", "Sessions"]], historyType)}
      ${selectWrap(subjectFilter, 'id="history-subject" aria-label="Filter history by subject"')}
    </div>
    ${records.length ? `<div class="history-panel surface">
      ${Array.from(groups.values(), entries => `<section class="history-day">
        <h2>${historyDateFormat.format(new Date(entries[0].at))}</h2>
        <ul class="history-list">${entries.map(entry => `
          <li class="history-row subject-${entry.color}">
            <span class="activity-icon subject-icon">${icon(entry.type === "task" ? "check" : "timer")}</span>
            <div><h3>${esc(entry.type === "task" ? entry.title : `${duration(entry.elapsed)} study session`)}</h3>
            <p>${esc(subjectName(entry))} · ${entry.type === "task" ? "Task completed" : entry.mode === "focus" ? "Focus timer" : "Stopwatch"}</p></div>
            <time datetime="${new Date(entry.at).toISOString()}">${clockFormat.format(new Date(entry.at))}</time>
          </li>`).join("")}</ul>
      </section>`).join("")}
    </div>` : empty("history", state.activity.length ? "No matching activity" : "No activity yet",
      state.activity.length ? "Change the filters to see more entries." : "Finish a task or save a study session to start your record.")}`;
}

function render() {
  const focused = document.activeElement;
  const current = route();
  root.dataset.theme = state.settings.theme;
  root.dataset.background = state.settings.background;
  root.dataset.motion = state.settings.motion ? "on" : "off";

  renderSidebar(current);
  renderTopbar(current);
  main.innerHTML = current.name === "overview" ? dashboard()
    : current.name === "progress" ? progressPage()
    : current.name === "history" ? historyPage()
    : tasksPage(current.subject);
  lastRenderedDay = dateKey();
  updateClocks();
  refreshIcons();
  if (focused?.id && focused !== main && !focused.isConnected && !dialog.open) {
    document.getElementById(focused.id)?.focus({ preventScroll: true });
  }
}

function openForm(title, fields, submitLabel, submit, extra = "", description = "") {
  dialog.innerHTML = `
    <div class="dialog-head"><h2 id="dialog-title">${title}</h2>${iconButton("Close dialog", "x", "close-dialog", { classes: "ghost" })}</div>
    ${description ? `<p class="dialog-description">${description}</p>` : ""}
    <form class="dialog-form">
      ${fields}
      <div class="form-actions">
        ${extra}
        ${button("Cancel", "", "close-dialog")}
        <button class="button primary" type="submit">${submitLabel}</button>
      </div>
    </form>`;
  dialog.querySelector("form").addEventListener("submit", event => {
    event.preventDefault();
    submit(new FormData(event.currentTarget), event.currentTarget);
  });
  refreshIcons();
  if (!dialog.open) dialog.showModal();
  dialog.querySelector("[autofocus]")?.focus();
}

function requiredName(data, form) {
  const name = String(data.get("name") ?? "").trim();
  if (!name) {
    const field = form.elements.name;
    field.setCustomValidity("Enter a name.");
    field.reportValidity();
    field.addEventListener("input", () => field.setCustomValidity(""), { once: true });
    return "";
  }
  return name;
}

function removeButton(label, action, id) {
  return button(label, "trash-2", action, { id, classes: "danger text-button" });
}

function taskDialog(taskId, subjectId) {
  const task = state.tasks.find(item => item.id === taskId);
  if (!state.subjects.length) {
    subjectDialog("", true);
    return;
  }

  const selected = subjectId || task?.subjectId || route().subject?.id || state.subjects[0].id;
  openForm(task ? "Edit task" : "Add a task", `
    <label class="form-field"><span>Task name</span>
      <input class="field" name="name" value="${esc(task?.title)}" placeholder="e.g. Review chapter 3" maxlength="140" required autofocus>
    </label>
    <label class="form-field"><span>Subject</span>
      ${selectWrap(subjectOptions(selected), 'name="subject" aria-label="Subject" required')}
    </label>
    <label class="form-field"><span>Due date <small>(optional)</small></span>
      <input class="field" name="due" type="date" value="${esc(task?.due)}">
    </label>`, task ? "Save changes" : "Add task", (data, form) => {
    const title = requiredName(data, form);
    if (!title) return;
    const nextSubject = String(data.get("subject"));
    const due = String(data.get("due"));
    dialog.close();
    mutate(current => {
      if (!current.subjects.some(subject => subject.id === nextSubject)) return false;
      if (task) {
        const target = current.tasks.find(item => item.id === task.id);
        if (!target) return false;
        Object.assign(target, { title, subjectId: nextSubject, due });
      } else {
        current.tasks.push({ id: uid(), title, subjectId: nextSubject, due, completionId: null });
      }
      if (taskFilter === "done" && !task) taskFilter = "all";
    }, task ? "Task updated." : "Task added.");
  }, task ? removeButton("Delete task", "confirm-delete-task", task.id) : "");
}

function choices(name, labels, selected, type) {
  const palette = type === "color" ? "subject" : type;
  return Object.entries(labels).map(([key, label]) => `
    <label class="${type}-choice ${palette}-${key}">
      <input type="radio" name="${name}" value="${key}" ${key === selected ? "checked" : ""}>
      ${type === "background" ? "" : `<span class="${type}-sample"></span>`}${label}
    </label>`).join("");
}

function subjectDialog(id, followWithTask = false) {
  const subject = state.subjects.find(item => item.id === id);
  const added = new Set(state.subjects.map(item => item.name.toLowerCase()));
  const presets = subjectCatalog.map(([category, , , names]) => {
    const available = names.filter(name => !added.has(name.toLowerCase()));
    return available.length ? `<optgroup label="${esc(category)}">${available.map(name => `<option>${esc(name)}</option>`).join("")}</optgroup>` : "";
  }).join("");
  openForm(subject ? "Edit subject" : "Add a subject", `
    ${!subject && presets ? `<label class="form-field"><span>Common subjects</span>
      ${selectWrap(`<option value="">Choose a subject or type your own</option>${presets}`, 'name="preset" aria-label="Common subjects"')}
    </label>` : ""}
    <label class="form-field"><span>Subject name</span>
      <input class="field" name="name" value="${esc(subject?.name)}" placeholder="e.g. Mathematics" maxlength="42" required autofocus>
    </label>
    <fieldset><legend>Subject color</legend><div class="color-options">
      ${choices("color", colors, subject?.color ?? "lavender", "color")}
    </div></fieldset>
  `, subject ? "Save changes" : "Add subject", (data, form) => {
    const name = requiredName(data, form);
    if (!name) return;
    const color = String(data.get("color"));
    const nextId = subject?.id ?? uid();
    if (!followWithTask) dialog.close();
    mutate(current => {
      if (subject) {
        const target = current.subjects.find(item => item.id === nextId);
        if (!target) return false;
        Object.assign(target, { name, color });
      } else {
        const preset = subjectCatalog.find(([, , , names]) => names.includes(name));
        current.subjects.push({ id: nextId, name, color, icon: preset?.[1] ?? "folder" });
      }
    }, subject ? "Subject updated." : "Subject added.");
    if (followWithTask) taskDialog("", nextId);
  }, subject ? removeButton("Delete subject", "confirm-delete-subject", subject.id) : "",
  followWithTask ? "Create a subject for your new task." : "");
  dialog.querySelector('[name="preset"]')?.addEventListener("change", event => {
    const chosen = event.target.value;
    if (!chosen) return;
    const form = event.target.form;
    form.elements.name.value = chosen;
    form.elements.name.setCustomValidity("");
    const preset = subjectCatalog.find(([, , , names]) => names.includes(chosen));
    form.elements.color.value = preset[2];
  });
}

function confirmDelete(kind, id) {
  const isTask = kind === "task";
  const entry = (isTask ? state.tasks : state.subjects).find(item => item.id === id);
  if (!entry) return;
  openForm(isTask ? "Delete this task?" : "Delete this subject?", "", isTask ? "Delete task" : "Delete subject", () => {
    dialog.close();
    if (route().subject?.id === id && !isTask) location.hash = "tasks";
    mutate(current => {
      if (isTask) {
        current.tasks = current.tasks.filter(task => task.id !== id);
      } else {
        current.subjects = current.subjects.filter(subject => subject.id !== id);
        current.tasks = current.tasks.filter(task => task.subjectId !== id);
        if (current.timer.subjectId === id) current.timer.subjectId = "";
      }
    }, isTask ? "Task deleted." : "Subject deleted.");
  }, "", isTask ? `Remove “${esc(entry.title)}” from your checklist. Past completions stay in your history.`
    : `Remove “${esc(entry.name)}” and its checklist. Past activity stays in your history.`);
}

function appearanceDialog() {
  const settings = state.settings;
  openForm("Customize appearance", `
    <fieldset><legend>Color theme</legend><div class="theme-options">
      ${choices("theme", themes, settings.theme, "theme")}
    </div></fieldset>
    <fieldset><legend>Background</legend><div class="background-options">
      ${choices("background", backgrounds, settings.background, "background")}
    </div></fieldset>
    <label class="toggle-field"><input type="checkbox" name="motion" ${settings.motion ? "checked" : ""}> Animate dashboard illustration</label>
  `, "Apply appearance", data => {
    dialog.close();
    mutate(current => {
      current.settings.theme = String(data.get("theme"));
      current.settings.background = String(data.get("background"));
      current.settings.motion = data.get("motion") !== null;
    }, "Appearance updated.");
  });
}

function timerSettingsDialog() {
  openForm("Timer settings", `
    <label class="form-field"><span>Focus length (minutes)</span>
      <input class="field" name="minutes" type="number" min="1" max="180" step="1" value="${state.settings.minutes}" required autofocus>
    </label>`, "Save settings", data => {
    const minutes = Number(data.get("minutes"));
    dialog.close();
    mutate(current => {
      current.settings.minutes = minutes;
      if (!current.timer.id) current.timer.minutes = minutes;
    }, "Focus length saved.");
  }, "", state.timer.id ? "This focus length applies to your next session." : "");
}

function subjectSnapshot(current, subjectId) {
  const subject = current.subjects.find(item => item.id === subjectId);
  const color = subject && Object.hasOwn(colors, subject.color) ? subject.color : "lavender";
  return {
    subjectId: subject?.id ?? "",
    subjectName: subject?.name ?? "General study",
    color,
  };
}

function completeTask(id, checked) {
  mutate(current => {
    const task = current.tasks.find(item => item.id === id);
    if (!task || Boolean(task.completionId) === checked) return false;
    if (checked) {
      task.completionId = uid();
      current.activity.push({
        id: task.completionId, type: "task", title: task.title, at: Date.now(),
        ...subjectSnapshot(current, task.subjectId),
      });
    } else {
      current.activity = current.activity.filter(entry => entry.id !== task.completionId);
      task.completionId = null;
    }
  }, checked ? "Task completed and logged." : "Task marked to do.");
}

function resetTimer(current) {
  Object.assign(current.timer, { id: null, minutes: current.settings.minutes, startedAt: null, carried: 0 });
}

function toggleTimer() {
  const now = Date.now();
  if (finishFocusIfDue(now)) return;
  mutate(current => {
    const timer = current.timer;
    if (timer.startedAt !== null) {
      timer.carried = runningElapsed(timer, now);
      timer.startedAt = null;
    } else {
      timer.id ??= uid();
      timer.startedAt = now;
    }
  });
}

function saveTimer(expectedId, now = Date.now(), automatic = false) {
  mutate(current => {
    const timer = current.timer;
    if (!expectedId || expectedId !== timer.id) return false;
    const elapsed = runningElapsed(timer, now);
    if (elapsed < 1000) return false;
    const allotted = timer.mode === "focus" ? timer.minutes * MINUTE : elapsed;
    const at = timer.startedAt !== null && elapsed > allotted ? now - (elapsed - allotted) : now;
    current.activity.push({
      id: timer.id, type: "session", mode: timer.mode, elapsed: Math.min(elapsed, allotted), at,
      ...subjectSnapshot(current, timer.subjectId),
    });
    resetTimer(current);
  }, automatic ? "Focus complete. Your session was saved." : "Study session saved.");
}

function finishFocusIfDue(now = Date.now()) {
  const timer = state.timer;
  if (!timer.id || timer.mode !== "focus" || runningElapsed(timer, now) < timer.minutes * MINUTE) return false;
  saveTimer(timer.id, now, true);
  return true;
}

function resetTimerDialog() {
  const expectedId = state.timer.id;
  openForm("Reset the timer?", "", "Reset timer", () => {
    dialog.close();
    mutate(current => {
      if (current.timer.id !== expectedId) return false;
      resetTimer(current);
    }, "Timer reset.");
  }, "", "This clears the time from your current session.");
}

function updateClocks() {
  const timer = state.timer;
  const text = clockText(timer);
  for (const clock of document.querySelectorAll("[data-clock]")) {
    if (clock.textContent !== text) clock.textContent = text;
    clock.classList.toggle("long", text.length > 5);
  }
  const ring = document.getElementById("clock");
  if (ring) {
    const elapsed = runningElapsed(timer);
    const sweep = timer.mode === "focus" ? Math.max(0, 1 - elapsed / (timer.minutes * MINUTE)) : 1;
    ring.style.setProperty("--sweep", `${sweep * 100}%`);
    const save = ring.closest(".timer").querySelector(".save-session");
    if (save) save.disabled = elapsed < 1000;
  }
}

function exportCsv() {
  const records = historyRecords();
  if (!records.length) return;
  const fields = [
    ["Date", "Time", "Activity", "Subject", "Task or timer mode", "Study seconds"],
    ...records.map(entry => [
      dateKey(entry.at), clockFormat.format(new Date(entry.at)), entry.type === "task" ? "Task completed" : "Study session",
      subjectName(entry), entry.type === "task" ? entry.title : entry.mode,
      entry.type === "session" ? Math.floor(entry.elapsed / 1000) : "",
    ]),
  ];
  const quote = value => {
    const text = String(value);
    const safe = /^\s*[=+@-]/.test(text) || /^[\t\r\n]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const content = fields.map(row => row.map(quote).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `stukit-activity-${dateKey()}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const app = document.querySelector("#app");
const mobileQuery = matchMedia("(max-width: 830px)");

function setMenu(open, restoreFocus = false) {
  app.classList.toggle("menu-open", open);
  sidebar.inert = mobileQuery.matches && !open;
  const toggle = topbar.querySelector(".mobile-menu");
  toggle?.setAttribute("aria-expanded", String(open));
  toggle?.setAttribute("aria-controls", "sidebar");
  if (open) sidebar.querySelector("[aria-current]")?.focus();
  if (restoreFocus) toggle?.focus();
}

function showTimer() {
  if (route().name !== "overview") {
    window.addEventListener("hashchange", showTimer, { once: true });
    location.hash = "overview";
    return;
  }
  document.getElementById("study-timer")?.scrollIntoView({ block: "center" });
  document.getElementById("timer-heading")?.focus({ preventScroll: true });
}

const actions = {
  "open-menu": () => setMenu(true),
  "close-menu": () => setMenu(false, true),
  "close-dialog": () => dialog.close(),
  "add-task": id => taskDialog("", id),
  "edit-task": id => taskDialog(id),
  "add-subject": () => subjectDialog(""),
  "edit-subject": id => subjectDialog(id),
  "confirm-delete-task": id => confirmDelete("task", id),
  "confirm-delete-subject": id => confirmDelete("subject", id),
  appearance: appearanceDialog,
  "timer-settings": timerSettingsDialog,
  "timer-mode": id => mutate(current => {
    if (current.timer.id) return false;
    current.timer.mode = id;
  }),
  "toggle-timer": toggleTimer,
  "save-session": () => saveTimer(state.timer.id),
  "reset-timer": resetTimerDialog,
  "show-timer": showTimer,
  "task-filter": id => { taskFilter = id; render(); },
  "select-period": id => { period = id; periodOffset = 0; render(); },
  "previous-period": () => { periodOffset--; render(); },
  "next-period": () => { if (periodOffset < 0) periodOffset++; render(); },
  "select-metric": id => { metric = id; render(); },
  "history-type": id => { historyType = id; render(); },
  export: exportCsv,
};

document.addEventListener("click", event => {
  if (!(event.target instanceof Element)) return;
  const action = event.target.closest("[data-action]");
  if (action) actions[action.dataset.action]?.(action.dataset.id);
  if (event.target.closest(".sidebar a")) setMenu(false);
});

document.addEventListener("change", event => {
  const input = event.target;
  if (input.dataset.task) completeTask(input.dataset.task, input.checked);
  if (input.id === "timer-subject") mutate(current => { current.timer.subjectId = input.value; });
  if (input.id === "history-subject") {
    historySubject = input.value;
    render();
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && app.classList.contains("menu-open") && !dialog.open) setMenu(false, true);
});

window.addEventListener("hashchange", () => {
  taskFilter = "all";
  window.scrollTo(0, 0);
  render();
  setMenu(false);
  main.focus({ preventScroll: true });
});
window.addEventListener("storage", event => {
  if (event.key !== STORAGE_KEY || unsavedChanges) return;
  const updated = readState();
  if (updated) {
    state = updated;
    render();
  }
});
mobileQuery.addEventListener("change", () => setMenu(false));

if (!readState()) writeState();
render();
setMenu(false);
finishFocusIfDue();
setInterval(() => {
  if (finishFocusIfDue()) return;
  if (lastRenderedDay !== dateKey()) render();
  updateClocks();
}, 250);
