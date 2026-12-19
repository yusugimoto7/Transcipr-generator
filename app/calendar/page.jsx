"use client";

import ZonedTimeInput from "../ZonedTimeInput";
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { publishStateOf } from "../../lib/calendar/publishState";
import { IG_ACCOUNTS, IG_ACCOUNT_NOTES, igPageOf } from "../../lib/calendar/igAccounts";
import { useSearchParams } from "next/navigation";
import {
  DndContext, DragOverlay, PointerSensor, MouseSensor, TouchSensor, KeyboardSensor, useSensor, useSensors,
  closestCenter, pointerWithin, rectIntersection, getFirstCollision, useDroppable, useDraggable,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Shell, apiAt, Avatar } from "../editing/ui";
import c from "./calendar.module.css";
import p from "./publishing.module.css";
import PostFiles from "./PostFiles";
import Composer, { NetChip, StatusPill } from "./Composer";
import AlbumEditor from "./AlbumEditor";
import ListMenu, { LIST_COLORS } from "./ListMenu";
import { WeekView, PostList, LIST_TABS, inTab, Tile, captionOf, ZoneBanner, LabelBars } from "./Publishing";
import { whenAll, pickerNote, dateLocale } from "../../lib/tz";
import { NETWORKS, STATUS, onNetworks, thumbOf, statusName, netName } from "./channels";
import { L, uiDir, isFa } from "../../lib/i18n";
import { AlertCircle, AlignLeft, Archive, ArrowRight, Copy, CalendarCheck, CalendarDays, CheckCircle2, FilePen, FileText, Hourglass, Menu as MenuIcon, Newspaper, Radio, Rocket, Settings2, SlidersHorizontal, Columns3, List as ListIcon, Sparkles, Check, Clock, Link2, MessageSquare, Megaphone, Paperclip, Pencil, Play, Plus, SquareCheck, Tag, Users, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Badge } from "../../components/ui/badge";
import { Input, Textarea } from "../../components/ui/input";
import { TRELLO_LABELS, COVER_COLORS, FILLED_LIST_COLORS, textOn } from "../../lib/calendar/palette";

const CH = [
  ["instagram", "IG", "Instagram"], ["tiktok", "TT", "TikTok"], ["youtube", "YT", "YouTube"],
  ["linkedin", "in", "LinkedIn page"], ["x", "X", "X"],
];
const CAPTION_MAX = { instagram: 2200, tiktok: 2200, youtube: 5000, linkedin: 3000, x: 280 };
const COLORS = {
  sky: "#5aa9e6", orange: "#f28c28", yellow: "#d9a923", purple: "#9b7fd4", green: "#4caf7a",
  red: "#e5484d", pink: "#e86fa8", lime: "#7fb236", gray: "#8b95a3", navy: "#2f5d9b",
  ...TRELLO_LABELS,
};
// Names are pairs, read with L() when drawn.
// What a Topic Engine topic stands at, and what was made from it (workspace keys), for the picker.
const TOPIC_STATUS = { new: ["جدید", "new"], active: ["در حال کار", "active"] };
const MADE_NAMES = { script: ["اسکریپت", "script"], article: ["مقاله", "article"], carousel: ["کاروسل", "carousel"], story: ["استوری", "story"], video: ["ویدیو", "video"], telegram: ["تلگرام", "Telegram"] };
// Colour keys as people read them in the labels form ("trello_green_dark" → "Trello green, dark").
const COLOR_NAMES = {
  sky: ["آسمانی", "sky"], orange: ["نارنجی", "orange"], yellow: ["زرد", "yellow"], purple: ["بنفش", "purple"], green: ["سبز", "green"],
  red: ["قرمز", "red"], pink: ["صورتی", "pink"], lime: ["لیمویی", "lime"], gray: ["خاکستری", "gray"], navy: ["سرمه‌ای", "navy"],
  blue: ["آبی", "blue"], black: ["مشکی", "black"],
};
function colorName(k) {
  const m = String(k).match(/^trello_([a-z]+?)(?:_(light|dark))?$/);
  if (!m) return COLOR_NAMES[k] ? L(COLOR_NAMES[k]) : k;
  const base = COLOR_NAMES[m[1]] ? L(COLOR_NAMES[m[1]]) : m[1];
  const shade = m[2] === "dark" ? L("، تیره", ", dark") : m[2] === "light" ? L("، روشن", ", light") : "";
  return `Trello ${base}${shade}`;
}
const LINKS = [["docs", ["Google Docs", "Google Docs"]], ["canva", ["Canva", "Canva"]], ["final", ["کار نهایی", "Final work"]], ["other", ["لینک دیگر", "Other link"]]];

const pad = (n) => String(n).padStart(2, "0");
function toLocalInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInput(v) {
  return v ? new Date(v).toISOString() : null;
}
function dayKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function shortWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleString(dateLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
function timeOf(iso) {
  return new Date(iso).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });
}
function initials(name) {
  return String(name || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
}
const hasFarsi = (t) => /[؀-ۿ]/.test(t || "");
const hostOf = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

// ---- card face ----------------------------------------------------------------------------------

function fileCount(media) {
  if (!media || media.kind === "none") return 0;
  return (media.items && media.items.length) || (media.url ? 1 : 0);
}

// When a date is: Trello colours a due date red when late and yellow when close.
function dueState(card) {
  if (!card.due_at) return "";
  if (card.status === "published" || card.due_complete) return "done";
  const t = new Date(card.due_at).getTime() - Date.now();
  return t < 0 ? "late" : t < 24 * 3600 * 1000 ? "soon" : "";
}

// Labels as soft tints with dark text (the new look), keyed by the board's colour names.
// A label's own colour as a solid bar (the app's colours as in lib/calendar/model.js LABEL_COLORS,
// Trello's as brought over).
const LABEL_HEX = {
  sky: "#5aa9e6", orange: "#f28c28", yellow: "#e9c46a", purple: "#9b7fd4", green: "#4caf7a",
  red: "#e5484d", pink: "#e86fa8", lime: "#94c94b", gray: "#8b95a3", navy: "#2f5d9b",
  ...TRELLO_LABELS,
};
// Trello's label colours, offered when someone makes a new label on a card.
const NEW_LABEL_COLORS = ["green", "yellow", "orange", "red", "purple", "blue", "sky", "lime", "pink", "black"].map((k) => "trello_" + k + "_dark");
const LABEL_TINT = {
  sky: ["#e0f2fe", "#075985"], orange: ["#ffedd5", "#9a3412"], yellow: ["#fef9c3", "#854d0e"], purple: ["#ede9fe", "#5b21b6"],
  green: ["#dcfce7", "#166534"], red: ["#fee2e2", "#991b1b"], pink: ["#fce7f3", "#9d174d"], lime: ["#ecfccb", "#3f6212"],
  gray: ["#f1efe9", "#3f3f46"], navy: ["#dbeafe", "#1e3a8a"],
  // Labels brought over from Trello keep their own solid colours.
  ...Object.fromEntries(Object.entries(TRELLO_LABELS).map(([k, hex]) => [k, [hex, textOn(hex)]])),
};
const STATUS_BADGE = { draft: "draft", pending: "pending", approved: "scheduled", scheduled: "scheduled", publishing: "scheduled", published: "published", failed: "failed" };

function CardFace({ card, board, users, onOpen }) {
  const labels = (card.labels || []).map((id) => board.labels.find((l) => l.id === id)).filter(Boolean);
  const people = (card.members || []).map((id) => users.find((u) => u.id === id)).filter(Boolean);
  const done = (card.checklist || []).filter((i) => i.done).length;
  const files = fileCount(card.media);
  const cover = thumbOf(card.media);
  const due = dueState(card);
  const stName = statusName(card.status);
  const nets = onNetworks(card);
  const dueTone = due === "late" ? "bg-[#fef2f2] text-[#b91c1c]" : due === "soon" ? "bg-[#fff7ed] text-[#9a3412]" : due === "done" ? "bg-[#f0fdf4] text-[#15803d]" : "text-muted";
  return (
    <div
      className="flex cursor-pointer select-none flex-col overflow-hidden rounded-[10px] border border-solid border-border bg-surface text-sm text-ink transition-shadow [touch-action:manipulation] hover:shadow-[0_0_0_2px_var(--orange)] focus-visible:shadow-[0_0_0_2px_var(--orange)] focus-visible:outline-none"
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
    >
      {card.cover && COVER_COLORS[card.cover.color] && <div className="h-9 w-full flex-none" style={{ background: COVER_COLORS[card.cover.color] }} aria-hidden />}
      {(cover || card.media?.kind === "video") && (
        <div className="relative grid h-[132px] place-items-center bg-[#1d3038] bg-cover bg-center" style={cover ? { backgroundImage: `url(${cover})` } : undefined}>
          {card.media.kind === "video" && (
            <span className="grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white">
              <Play size={14} fill="currentColor" />
            </span>
          )}
          {files > 1 && <span className="absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11.5px] font-bold text-white">1/{files}</span>}
        </div>
      )}
      <div className="flex flex-col gap-2 px-3 py-2.5">
        {labels.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {labels.map((l) => {
              const [bg, fg] = LABEL_TINT[l.color] || LABEL_TINT.gray;
              return (
                <span key={l.id} className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap rounded-[5px] px-1.5 py-px text-[11px] font-semibold" style={{ background: bg, color: fg }} title={l.name}>
                  {l.name}
                </span>
              );
            })}
          </div>
        )}
        <div dir="auto" className={`${c.cardTitle} ${hasFarsi(card.title) ? c.fa : ""} font-medium`}>
          {card.title}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          {(card.publish_at || nets.length > 0) && (
            <Badge variant={STATUS_BADGE[card.status] || "draft"} title={`${stName}${card.publish_at ? " · " + whenAll(card.publish_at) : ""}`}>
              {card.status === "published" ? <Check size={12} /> : <CalendarDays size={12} />}
              {card.publish_at ? shortWhen(card.publish_at) : stName}
            </Badge>
          )}
          {card.due_at && (
            <span className={`inline-flex items-center gap-1 rounded-[5px] px-1.5 py-px ${dueTone}`} title={`${L("آماده تا", "Ready by")} · ${whenAll(card.due_at)}`}>
              {card.due_complete ? <Check size={12} /> : <Clock size={12} />} {shortWhen(card.due_at)}
            </span>
          )}
          {card.description && (
            <span className="inline-flex" title={L("این کارت توضیح دارد", "This card has a description")}>
              <AlignLeft size={13} />
            </span>
          )}
          {card.checklist && card.checklist.length > 0 && (
            <span className={`inline-flex items-center gap-1 rounded-[5px] px-1.5 py-px ${done === card.checklist.length ? "bg-[#f0fdf4] text-[#15803d]" : ""}`} title={L("چک‌لیست", "Checklist")}>
              <SquareCheck size={12} /> {done}/{card.checklist.length}
            </span>
          )}
          {files + (card.attachments || []).length > 0 && (
            <span className="inline-flex items-center gap-1" title={L(`${files + (card.attachments || []).length} فایل و لینک`, `${files + (card.attachments || []).length} file${files + (card.attachments || []).length > 1 ? "s" : ""} and links`)}>
              <Paperclip size={12} /> {files + (card.attachments || []).length}
            </span>
          )}
          {card.stale_approval && <Badge variant="pending">{L("بعد از تأیید عوض شده", "changed after approval")}</Badge>}
          {nets.map((n) => (
            <NetChip key={n.key} k={n.key} state={publishStateOf((card.publish || {})[n.key])} />
          ))}
          {nets.some((n) => n.key === "instagram") && (
            <span className="text-[11.5px] text-muted" title={L("صفحه اینستاگرامی که این پست به آن می‌رود", "The Instagram page this post goes to")}>
              {IG_ACCOUNTS[igPageOf(card, board && board.labels)]}
            </span>
          )}
          {(people.length > 0 || ((card.trello && card.trello.unmapped) || []).length > 0) && (
            <span className="ml-auto flex gap-0.5">
              {people.map((u) => (
                <Avatar key={u.id} user={u} size={24} />
              ))}
              {((card.trello && card.trello.unmapped) || []).map((name) => (
                <span key={name} title={name} className="grid h-6 w-6 place-items-center rounded-full bg-[#5b6675] text-[10px] font-bold text-white">
                  {initials(name)}
                </span>
              ))}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function SortableCard({ card, ...rest }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: card.id, data: { type: "card" } });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={isDragging ? c.dragging : ""} {...attributes} {...listeners}>
      <CardFace card={card} {...rest} />
    </div>
  );
}

function ListColumn({ list, cards, board, users, admin, onOpen, onAdd, onListOp }) {
  const { setNodeRef } = useDroppable({ id: list.id, data: { type: "list" } });
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [atTop, setAtTop] = useState(false);
  // A list of hundreds (the Trello "Completed" lists) draws a page at a time, so a phone stays quick.
  const [shown, setShown] = useState(60);
  const submit = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    await onAdd(list.id, title.trim(), atTop ? { top: true } : {});
    setTitle("");
  };
  const tint = list.color && LIST_COLORS[list.color] ? LIST_COLORS[list.color][1] : "";
  const fill = list.color && FILLED_LIST_COLORS[list.color] ? FILLED_LIST_COLORS[list.color] : "";
  const visible = cards.slice(0, shown);
  const dot = fill ? "rgba(255,255,255,0.6)" : tint || (list.role === "scheduled" ? "#1d4ed8" : list.role === "published" ? "#15803d" : "var(--orange)");
  return (
    <section ref={setNodeRef} className={`${c.list} ${fill ? c.listFill : ""}`} aria-label={list.name} style={fill ? { background: fill } : tint ? { boxShadow: `inset 0 3px 0 ${tint}` } : undefined}>
      <div className="flex items-center gap-2 px-1.5 pb-0.5 pt-1">
        <span className="h-2 w-2 flex-none rounded-full" style={{ background: dot }} aria-hidden />
        <h2 className="m-0 flex-1 text-sm font-semibold text-ink" dir="auto">
          {list.name}
        </h2>
        {list.role === "scheduled" && <CalendarDays size={14} className="text-muted" aria-label={L("پست‌های تأییدشده به این‌جا می‌آیند", "Approved posts move here")} />}
        {list.role === "published" && <Check size={14} className="text-muted" aria-label={L("پست‌ها بعد از انتشار به این‌جا می‌آیند", "Posts move here once published")} />}
        <span className="text-xs text-muted">{cards.length}</span>
        <ListMenu list={list} lists={board.lists} cards={cards} admin={admin} onOp={onListOp} onAddTop={() => (setAtTop(true), setAdding(true))} />
      </div>
      <SortableContext items={visible.map((x) => x.id)} strategy={verticalListSortingStrategy}>
        <div className={c.cards}>
          {visible.map((card) => (
            <SortableCard key={card.id} card={card} board={board} users={users} onOpen={() => onOpen(card.id)} />
          ))}
          {cards.length > shown && (
            <Button variant="outline" size="sm" onClick={() => setShown(shown + 100)}>
              {L(`${Math.min(100, cards.length - shown)} تای دیگر (${cards.length - shown} مانده)`, `Show ${Math.min(100, cards.length - shown)} more (${cards.length - shown} left)`)}
            </Button>
          )}
        </div>
      </SortableContext>
      {adding ? (
        <form onSubmit={submit} className="flex flex-col gap-1.5">
          <Textarea id={`new-${list.id}`} className="min-h-[56px]" autoFocus placeholder={L("عنوان کارت", "Card title")} value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && submit(e)} />
          <div className="flex gap-1.5">
            <Button size="sm">{L("افزودن کارت", "Add card")}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)} aria-label={L("انصراف", "Cancel")}>
              <X />
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="ghost" size="sm" className="justify-start text-muted" onClick={() => (setAtTop(false), setAdding(true))}>
          <Plus /> {L("افزودن کارت", "Add a card")}
        </Button>
      )}
    </section>
  );
}

// Position between the neighbours, so only the moved card is written (as in Trello).
function posBetween(prev, next) {
  if (prev && next) return (prev.pos + next.pos) / 2;
  if (prev) return prev.pos + 1000;
  if (next) return next.pos / 2;
  return 1000;
}

function BoardView({ board, users, admin, filter, onOpen, onMove, onAdd, onListOp }) {
  const sensors = useSensors(
    // The mouse picks a card up by moving; a finger only by holding (below), never by swiping, so a
    // swipe along the board cannot start a drag.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A finger resting on a card while a swipe starts (or while a fling is stopped) must not pick the
    // card up: the board then stopped between two lists with snapping off.
    useSensor(TouchSensor, { activationConstraint: { delay: 400, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const byId = useMemo(() => Object.fromEntries(board.cards.map((x) => [x.id, x])), [board]);
  const build = useCallback(() => {
    const cols = {};
    for (const l of board.lists) cols[l.id] = [];
    for (const card of [...board.cards].sort((a, b) => a.pos - b.pos)) if (cols[card.list_id] && filter(card)) cols[card.list_id].push(card.id);
    return cols;
  }, [board, filter]);
  const [cols, setCols] = useState(build);
  const [active, setActive] = useState(null);
  useEffect(() => {
    if (!active) setCols(build());
  }, [build, active]);
  // Snapping is off while a card is dragged, so after a drag settle on the nearest list by hand
  // (phones show one list at a time). If the browser never reports the end of a touch drag, a
  // lifted finger ends it here, so the board never stays dimmed.
  const boardRef = useRef(null);
  useEffect(() => {
    if (active || typeof window === "undefined" || !window.matchMedia("(max-width: 600px)").matches) return;
    const t = setTimeout(() => {
      const el = boardRef.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const mid = box.left + box.width / 2;
      let off = 0;
      let best = Infinity;
      for (const l of el.children) {
        const r = l.getBoundingClientRect();
        const d = r.left + r.width / 2 - mid;
        if (Math.abs(d) < best) (best = Math.abs(d)), (off = d);
      }
      if (best > 2 && best < box.width) el.scrollBy({ left: off, behavior: "smooth" });
    }, 80);
    return () => clearTimeout(t);
  }, [active]);
  useEffect(() => {
    if (!active) return;
    let t;
    const lifted = () => {
      clearTimeout(t);
      t = setTimeout(() => setActive(null), 250);
    };
    window.addEventListener("touchend", lifted);
    window.addEventListener("touchcancel", lifted);
    return () => {
      clearTimeout(t);
      window.removeEventListener("touchend", lifted);
      window.removeEventListener("touchcancel", lifted);
    };
  }, [active]);
  const findCol = (id) => (cols[id] ? id : Object.keys(cols).find((k) => cols[k].includes(id)));

  // What the finger is over, as in dnd-kit's own board example: the list under the pointer (any
  // part of it, so an empty list takes a drop too), then the nearest card inside that list. The
  // default "closest corners" picked a far list once the board had scrolled sideways.
  const collision = useCallback(
    (args) => {
      const hits = pointerWithin(args);
      const found = hits.length ? hits : rectIntersection(args);
      let over = getFirstCollision(found, "id");
      if (over == null) return [];
      const ids = cols[over];
      if (ids && ids.length) {
        const inside = closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((d) => d.id !== over && ids.includes(d.id)) });
        if (inside[0]) over = inside[0].id;
      }
      return [{ id: over }];
    },
    [cols]
  );

  const onDragOver = ({ active: a, over }) => {
    if (!over) return;
    const from = findCol(a.id);
    const to = findCol(over.id);
    if (!from || !to || from === to) return;
    setCols((prev) => {
      const target = [...prev[to]];
      const i = prev[to].indexOf(over.id);
      target.splice(i < 0 ? target.length : i, 0, a.id);
      return { ...prev, [from]: prev[from].filter((x) => x !== a.id), [to]: target };
    });
  };
  const onDragEnd = ({ active: a, over }) => {
    setActive(null);
    if (!over) return setCols(build());
    const col = findCol(a.id);
    let ids = [...cols[col]];
    const oi = ids.indexOf(a.id);
    const ni = cols[over.id] ? ids.length - 1 : ids.indexOf(over.id);
    if (ni >= 0 && oi !== ni) {
      ids.splice(oi, 1);
      ids.splice(ni, 0, a.id);
      setCols({ ...cols, [col]: ids });
    }
    const idx = ids.indexOf(a.id);
    const card = byId[a.id];
    const prev = byId[ids[idx - 1]];
    const next = byId[ids[idx + 1]];
    if (card.list_id === col && (!prev || prev.pos < card.pos) && (!next || next.pos > card.pos)) return;
    onMove(a.id, { list_id: col, pos: posBetween(prev, next) });
  };
  return (
    <DndContext sensors={sensors} collisionDetection={collision} autoScroll={{ threshold: { x: 0.18, y: 0.15 }, acceleration: 12 }} onDragStart={(e) => setActive(e.active.id)} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={() => setActive(null)}>
      <div ref={boardRef} className={`${c.board} ${active ? c.boardDragging : ""}`}>
        {board.lists.map((l) => (
          <ListColumn key={l.id} list={l} cards={(cols[l.id] || []).map((id) => byId[id]).filter(Boolean)} board={board} users={users} admin={admin} onOpen={onOpen} onAdd={onAdd} onListOp={onListOp} />
        ))}
      </div>
      <DragOverlay>{active && byId[active] ? <div className={c.overlay}><CardFace card={byId[active]} board={board} users={users} onOpen={() => {}} /></div> : null}</DragOverlay>
    </DndContext>
  );
}

// Phones get the compact month grid (PhoneMonth) instead of the wide one.
function useNarrow(px = 700) {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(`(max-width: ${px}px)`);
    const on = () => setNarrow(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [px]);
  return narrow;
}

// A phone's month, as in a phone's own calendar app: the whole month as a grid of days with a dot
// per post (coloured by where it stands), and the chosen day's posts listed under it.
function PhoneMonth({ days, month, byDay, dues, onOpen, onOpenCard, onNew }) {
  const today = dayKey(new Date());
  const inMonth = days.filter((d) => d.getMonth() === month);
  const [picked, setPicked] = useState("");
  const sel = picked && inMonth.some((d) => dayKey(d) === picked) ? picked : inMonth.some((d) => dayKey(d) === today) ? today : dayKey(inMonth[0]);
  const selDate = days.find((d) => dayKey(d) === sel) || inMonth[0];
  const posts = byDay[sel] || [];
  const due = dues[sel] || [];
  return (
    <div className={c.pmWrap}>
      <div className={c.pmGrid}>
        {(isFa() ? ["د", "س", "چ", "پ", "ج", "ش", "ی"] : ["M", "T", "W", "T", "F", "S", "S"]).map((d, i) => (
          <div key={i} className={c.pmDow}>
            {d}
          </div>
        ))}
        {days.map((d) => {
          const k = dayKey(d);
          const list = byDay[k] || [];
          return (
            <button
              key={k}
              className={`${c.pmDay} ${d.getMonth() !== month ? c.pmOther : ""} ${k === today ? c.pmToday : ""} ${k === sel ? c.pmSel : ""}`}
              onClick={() => setPicked(k)}
              aria-label={d.toLocaleDateString(dateLocale(), { weekday: "long", month: "long", day: "numeric", year: "numeric" }) + (list.length ? L(`، ${list.length} پست`, `, ${list.length} post${list.length > 1 ? "s" : ""}`) : "")}
            >
              <span className={c.pmNum}>{d.getDate()}</span>
              <span className={c.pmDots}>
                {list.slice(0, 3).map((card) => (
                  <i key={card.id} style={{ background: (STATUS[card.status] || STATUS.draft).color }} />
                ))}
                {(dues[k] || []).length > 0 && list.length < 3 && <i className={c.pmDueDot} />}
              </span>
            </button>
          );
        })}
      </div>
      <section className={c.pmList}>
        <div className={c.agHead}>
          <span className={c.agNum}>{selDate.getDate()}</span>
          <span>{selDate.toLocaleDateString(dateLocale(), { weekday: "long", month: "long" })}</span>
          <span className={c.grow} />
          <button className={`${c.btn}`} onClick={() => onNew(new Date(selDate.getFullYear(), selDate.getMonth(), selDate.getDate(), 18).toISOString())}>
            {L("+ پست برای این روز", "+ Post this day")}
          </button>
        </div>
        {posts.map((card) => (
          <Tile key={card.id} card={card} onOpen={onOpen} drag={false} />
        ))}
        {due.map((card) => (
          <span key={"d" + card.id} className={c.due} onClick={() => (onOpenCard || onOpen)(card)} dir="auto">
            {L("موعد: ", "Due: ")}{card.title}
          </span>
        ))}
        {!posts.length && !due.length && <span className={c.muted} dir={uiDir()}>{L("برای این روز چیزی برنامه‌ریزی نشده.", "Nothing planned on this day.")}</span>}
      </section>
    </div>
  );
}

// Links in a card's text open at once in a new tab (Hamed, Nov 24 2026: a Google Drive folder in the
// description had to be copied and pasted); a tap elsewhere still opens the box for editing.
function Linked({ text }) {
  const parts = String(text || "").split(/(https?:\/\/[^\s<>"']+)/g);
  return parts.map((t, i) =>
    i % 2 ? (
      <a key={i} href={t.replace(/[).,]+$/, "")} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} style={{ color: "#0c66e4", textDecoration: "underline", wordBreak: "break-all" }}>
        {t}
      </a>
    ) : (
      <React.Fragment key={i}>{t}</React.Fragment>
    )
  );
}

// ---- month view ---------------------------------------------------------------------------------

// A card's due date on the month grid, dragged to another day to move it (Yegane, Nov 10 2026: cards
// could not be moved on the calendar as on Trello). A tap opens the card itself.
function DueChip({ card, onOpen }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: "due:" + card.id });
  return (
    <span ref={setNodeRef} {...attributes} {...listeners} className={c.due} onClick={() => onOpen(card)} dir="auto" style={{ opacity: isDragging ? 0.4 : 1, touchAction: "none", cursor: "grab" }}>
      <LabelBars hex={card.label_hex} names={card.label_names} />
      {L("موعد: ", "Due: ")}{card.title}
    </span>
  );
}

function DayCell({ date, month, cards, dues, onOpen, onOpenCard, onNew }) {
  const { setNodeRef, isOver } = useDroppable({ id: "day-" + dayKey(date) });
  const today = dayKey(date) === dayKey(new Date());
  return (
    <div ref={setNodeRef} onDoubleClick={() => onNew(new Date(date.getFullYear(), date.getMonth(), date.getDate(), 18).toISOString())} className={`${c.day} ${date.getMonth() !== month ? c.other : ""} ${today ? c.today : ""} ${isOver ? c.over : ""}`}>
      <span className={c.num}>{date.getDate()}</span>
      {cards.map((card) => (
        <Tile key={card.id} card={card} onOpen={onOpen} />
      ))}
      {dues.map((card) => (
        <DueChip key={"d" + card.id} card={card} onOpen={onOpenCard || onOpen} />
      ))}
    </div>
  );
}

function Unscheduled({ cards, onOpen }) {
  const { setNodeRef, isOver } = useDroppable({ id: "unscheduled" });
  return (
    <aside ref={setNodeRef} className={c.side} style={isOver ? { background: "#fff4e5" } : undefined}>
      <div className={c.listHead}>
        <span className={c.grow}>{L("بدون تاریخ انتشار", "No publish date")}</span>
        <span className={c.count}>{cards.length}</span>
      </div>
      <span className={c.muted} dir={uiDir()}>{L("یک پست را روی یک روز بکش تا زمان‌بندی بشه، یا برگردون این‌جا تا زمانش برداشته بشه.", "Drag a post onto a day to schedule it, or back here to unschedule.")}</span>
      {cards.map((card) => (
        <Tile key={card.id} card={card} onOpen={onOpen} />
      ))}
    </aside>
  );
}

function MonthView({ cards, dueCards, onOpen, onOpenCard, onMove, onNew }) {
  const [anchor, setAnchor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  // On unless switched off on this device (Yegane, Nov 10 2026: with it off, cards with only a due date
  // never showed on the calendar)
  const [showDue, setShowDueState] = useState(() => {
    try {
      return localStorage.getItem("cal:showDue") !== "0";
    } catch (_) {
      return true;
    }
  });
  const setShowDue = (v) => {
    setShowDueState(v);
    try {
      localStorage.setItem("cal:showDue", v ? "1" : "0");
    } catch (_) {}
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } })
  );
  const start = new Date(anchor);
  start.setDate(1 - ((anchor.getDay() + 6) % 7)); // weeks start on Monday
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const byDay = {};
  const dueDay = {};
  for (const card of cards) {
    if (card.publish_at) (byDay[dayKey(new Date(card.publish_at))] ||= []).push(card);
  }
  // due dates come from every card on the board, planning cards too, not only posts
  for (const card of dueCards || cards) if (showDue && card.due_at) (dueDay[dayKey(new Date(card.due_at))] ||= []).push(card);
  for (const k of Object.keys(byDay)) byDay[k].sort((a, b) => new Date(a.publish_at) - new Date(b.publish_at));
  const unscheduled = cards.filter((x) => !x.publish_at && x.status !== "published" && onNetworks(x).length);
  const [active, setActive] = useState(null);
  const onDragEnd = ({ active: a, over }) => {
    setActive(null);
    if (!over) return;
    if (String(a.id).startsWith("due:")) {
      const card = (dueCards || cards).find((x) => x.id === String(a.id).slice(4));
      if (!card || !String(over.id).startsWith("day-")) return;
      const [y, m, d] = over.id.slice(4).split("-").map(Number);
      const old = new Date(card.due_at);
      const when = new Date(y, m - 1, d, old.getHours(), old.getMinutes());
      if (when.getTime() !== old.getTime()) onMove(card, { due_at: when.toISOString() });
      return;
    }
    const card = cards.find((x) => x.id === a.id);
    if (over.id === "unscheduled") {
      if (card.publish_at) onMove(card, { publish_at: null });
      return;
    }
    const [y, m, d] = over.id.slice(4).split("-").map(Number);
    const old = card.publish_at ? new Date(card.publish_at) : null;
    const when = new Date(y, m - 1, d, old ? old.getHours() : 18, old ? old.getMinutes() : 0);
    if (!old || when.getTime() !== old.getTime()) onMove(card, { publish_at: when.toISOString() });
  };
  const narrow = useNarrow();
  const title = anchor.toLocaleString(dateLocale(), { month: "long", year: "numeric" });
  return (
    <DndContext sensors={sensors} onDragStart={(e) => setActive(e.active.id)} onDragEnd={onDragEnd} onDragCancel={() => setActive(null)}>
      <div className={c.bar} style={{ marginBottom: 8 }}>
        <button className={c.btn} onClick={() => setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1))} aria-label={L("ماه قبل", "Previous month")}>
          ‹
        </button>
        <button className={c.btn} onClick={() => setAnchor(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>
          {L("امروز", "Today")}
        </button>
        <button className={c.btn} onClick={() => setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1))} aria-label={L("ماه بعد", "Next month")}>
          ›
        </button>
        <strong style={{ fontSize: 17 }}>{title}</strong>
        <span className={c.grow} />
        <label className={c.muted} style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input id="show-due" type="checkbox" checked={showDue} onChange={(e) => setShowDue(e.target.checked)} /> {L("نمایش موعدها", "Show due dates")}
        </label>
      </div>
      {narrow ? (
        <>
          <PhoneMonth days={days} month={anchor.getMonth()} byDay={byDay} dues={dueDay} onOpen={onOpen} onOpenCard={onOpenCard} onNew={onNew} />
          {unscheduled.length > 0 && <Unscheduled cards={unscheduled} onOpen={onOpen} />}
        </>
      ) : (
      <div className={c.calWrap}>
        <Unscheduled cards={unscheduled} onOpen={onOpen} />
        <div className={c.gridScroll}>
          <div className={c.grid}>
            {(isFa() ? ["دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه", "یکشنبه"] : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]).map((d) => (
              <div key={d} className={c.dow}>
                {d}
              </div>
            ))}
            {days.map((d) => (
              <DayCell key={dayKey(d)} date={d} month={anchor.getMonth()} cards={byDay[dayKey(d)] || []} dues={dueDay[dayKey(d)] || []} onOpen={onOpen} onOpenCard={onOpenCard} onNew={onNew} />
            ))}
          </div>
        </div>
      </div>
      )}
      <DragOverlay>{active ? <div className={c.mini}>{(dueCards || cards).find((x) => x.id === String(active).replace(/^due:/, ""))?.title}</div> : null}</DragOverlay>
    </DndContext>
  );
}

// ---- card editor --------------------------------------------------------------------------------

// The card window's side button and section. Kept outside CardEditor: defined inside it they were a
// new component on every render, so React rebuilt them on each keystroke and the description box lost
// its cursor (Yegane, Nov 10 2026: letters came out jumbled and backspace did nothing).
function SideBtn({ k, Icon, label, onClick, tone, pop, setPop }) {
  return (
    <Button
      variant="outline"
      className={`h-10 justify-start gap-2.5 px-3 max-md:h-12 max-md:rounded-[10px] ${pop === k ? "border-primary bg-primary-soft" : ""} ${tone || ""}`}
      onClick={onClick || (() => setPop(pop === k ? "" : k))}
    >
      <Icon className="text-muted" /> {label}
    </Button>
  );
}
function Section({ Icon, title, children }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="m-0 flex items-center gap-2 text-[15px] font-semibold text-ink">
        <Icon size={16} className="text-muted" aria-hidden /> {title}
      </h3>
      {children}
    </section>
  );
}

// A card opened, as on Trello: everything saves as you change it (no Save button). The title and
// the description also save a few seconds after typing stops, when the field is left, when the phone
// switches app and when the card closes; an unsent comment is kept on the device until it is sent
// (Hamed, Nov 4 2026: "it should save every 5 seconds or so, like Trello").
function CardEditor({ boardId, cardId, board, users, me, onClose, onChanged, onCompose, onOpenCard }) {
  const [card, setCard] = useState(null);
  const [comments, setComments] = useState([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(""); // "" | "saving" | "saved"
  const [pop, setPop] = useState(""); // labels | members | dates | links | move
  const [title, setTitle] = useState("");
  // The title box grows with the title, so a long Persian title is never cut to one line.
  const titleRef = useRef(null);
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [title]);
  const [desc, setDesc] = useState(null); // null: not editing
  const [item, setItem] = useState("");
  const [comment, setComment] = useState("");
  const [links, setLinks] = useState({});
  const [newLabel, setNewLabel] = useState({ name: "", color: NEW_LABEL_COLORS[5] });
  const load = useCallback(async () => {
    const d = await calApi(`/boards/${boardId}/cards/${cardId}`);
    setCard(d.card);
    setTitle(d.card.title);
    setLinks(d.card.links || {});
    setComments(d.comments);
    setComment((x) => x || draft("comment"));
    const kept = draft("desc");
    if (kept && kept !== (d.card.description || "")) setDesc((x) => (x === null ? kept : x));
  }, [boardId, cardId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);
  useEffect(() => {
    const esc = (e) => e.key === "Escape" && (pop ? setPop("") : close());
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  });

  const draftKey = (k) => `cal-draft:${cardId}:${k}`;
  const keep = (k, v) => {
    try {
      v ? localStorage.setItem(draftKey(k), v) : localStorage.removeItem(draftKey(k));
    } catch (_) {}
  };
  const draft = (k) => {
    try {
      return localStorage.getItem(draftKey(k)) || "";
    } catch (_) {
      return "";
    }
  };
  // Changes go to the server one after another, and only the answer to the latest one is shown
  // (Yegane, Nov 10 2026: a second label or member picked quickly vanished, because the answer to the
  // first change arrived after it and drew the card without it, and could even reach the server last).
  const queue = useRef(Promise.resolve());
  const seq = useRef(0);
  const cardRef = useRef(null);
  cardRef.current = card;
  const commit = (fields) => {
    const n = ++seq.current;
    setCard((x) => ({ ...x, ...fields }));
    setSaving("saving");
    setError("");
    const run = queue.current.then(async () => {
      try {
        const d = await calApi(`/boards/${boardId}/cards/${cardId}`, { method: "PATCH", body: fields });
        if (n === seq.current) {
          setCard((x) => ({ ...x, ...d.card }));
          setSaving("saved");
          onChanged();
        }
      } catch (e) {
        setError(e.message);
        setSaving("");
        if (n === seq.current) load().catch(() => {});
      }
    });
    queue.current = run;
    return run;
  };
  const saveTitle = () => card && title.trim() && title.trim() !== card.title && commit({ title: title.trim() });
  const saveDesc = () => {
    if (!card || desc === null || desc === (card.description || "")) return null;
    keep("desc", "");
    return commit({ description: desc });
  };
  // the latest typing, for the timers and the page-hidden flush, which outlive a render
  const flushRef = useRef(null);
  flushRef.current = () => Promise.all([saveTitle(), saveDesc()]);
  useEffect(() => {
    if (!card || desc === null || desc === (card.description || "")) return;
    keep("desc", desc);
    const t = setTimeout(() => flushRef.current(), 3000);
    return () => clearTimeout(t);
  }, [desc]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!card || !title.trim() || title.trim() === card.title) return;
    const t = setTimeout(() => flushRef.current(), 3000);
    return () => clearTimeout(t);
  }, [title]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const hide = () => document.visibilityState === "hidden" && flushRef.current();
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", hide);
    };
  }, []);
  // only once the card is in: the empty box of the first render must not wipe the kept draft
  useEffect(() => {
    if (card) keep("comment", comment);
  }, [comment]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = async () => {
    await flushRef.current();
    onClose();
  };
  const action = async (a) => {
    try {
      await calApi(`/boards/${boardId}/cards/${cardId}/action`, { method: "POST", body: { action: a } });
      onChanged();
      if (a === "archive") return onClose();
      await load();
    } catch (e) {
      setError(e.message);
    }
  };
  // Trello's Copy: the copy opens at once (Yegane, Nov 10 2026: every card was made from nothing)
  const copy = async () => {
    await flushRef.current();
    try {
      const d = await calApi(`/boards/${boardId}/cards/${cardId}/action`, { method: "POST", body: { action: "copy" } });
      await onChanged();
      if (onOpenCard) onOpenCard(d.card.id);
    } catch (e) {
      setError(e.message);
    }
  };
  // a new label made from the card, by anyone, and put on it at once
  const makeLabel = async (e) => {
    e.preventDefault();
    if (!newLabel.name.trim()) return;
    try {
      const d = await calApi(`/boards/${boardId}/labels`, { method: "POST", body: newLabel });
      setNewLabel((x) => ({ ...x, name: "" }));
      if (!((cardRef.current && cardRef.current.labels) || []).includes(d.label.id)) toggle("labels", d.label.id);
      await onChanged();
    } catch (err) {
      setError(err.message);
    }
  };
  const addComment = async (e) => {
    e.preventDefault();
    const text = comment.trim();
    if (!text) return;
    // shown at once, as on Trello; taken back and returned to the box if the save fails
    const temp = { id: "pending-" + Date.now(), type: "comment", by: me && me.id, text, at: Date.now(), pending: true };
    setComments((x) => [...x, temp]);
    setComment("");
    setSaving("saving");
    try {
      const d = await calApi(`/boards/${boardId}/cards/${cardId}/comments`, { method: "POST", body: { text } });
      setComments((x) => x.map((m) => (m.id === temp.id ? d.comment : m)));
      setSaving("saved");
    } catch (err) {
      setComments((x) => x.filter((m) => m.id !== temp.id));
      setComment(text);
      setSaving("");
      setError(err.message);
    }
  };
  const person = (id) => users.find((u) => u.id === id) || { id, name: id === "scheduler" ? L("زمان‌بند", "Scheduler") : String(id).startsWith("trello:") ? String(id).slice(7) : L("یک نفر", "Someone") };
  // from the card as it is now on screen, with every pick so far, not as it was when this render began
  const toggle = (k, id) => {
    const cur = (cardRef.current && cardRef.current[k]) || [];
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    cardRef.current = { ...cardRef.current, [k]: next };
    return commit({ [k]: next });
  };
  const setCheck = (list) => commit({ checklist: list });

  if (!card)
    return (
      <div className={c.modalBg}>
        <div className={c.modal2} style={{ padding: 24 }}>
          <p className={c.muted}>{error || L("در حال بارگذاری…", "Loading…")}</p>
          {error && (
            <button className={c.btn} onClick={onClose}>
              {L("بستن", "Close")}
            </button>
          )}
        </div>
      </div>
    );

  const list = board.lists.find((l) => l.id === card.list_id);
  const labels = (card.labels || []).map((id) => board.labels.find((l) => l.id === id)).filter(Boolean);
  const people = (card.members || []).map(person);
  const cover = thumbOf(card.media);
  const coverHex = card.cover && COVER_COLORS[card.cover.color];
  const done = (card.checklist || []).filter((i) => i.done).length;
  const total = (card.checklist || []).length;
  const due = dueState(card);
  const popTitle = { labels: L("برچسب‌ها", "Labels"), members: L("اعضا", "Members"), dates: L("تاریخ‌ها", "Dates"), links: L("لینک‌ها", "Links"), move: L("جابه‌جایی کارت", "Move card") }[pop];
  const popover = pop && (
    <div
      className="z-20 flex flex-col gap-2.5 rounded-[12px] border border-solid border-border bg-surface p-3 shadow-[0_12px_32px_rgba(9,30,66,0.2)] max-md:fixed max-md:inset-x-3 max-md:bottom-3 max-md:max-h-[70dvh] max-md:overflow-y-auto md:absolute md:right-[calc(100%+8px)] md:top-0 md:w-72"
      role="dialog"
      aria-label={popTitle}
    >
      <div className="flex items-center justify-between text-sm font-semibold text-ink">
        {popTitle}
        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => setPop("")} aria-label={L("بستن", "Close")}>
          <X />
        </Button>
      </div>
      {pop === "labels" &&
        board.labels.map((l) => {
          const on = (card.labels || []).includes(l.id);
          const [bg, fg] = LABEL_TINT[l.color] || LABEL_TINT.gray;
          return (
            <label key={l.id} className="flex cursor-pointer items-center gap-2.5 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[var(--orange)]" checked={on} onChange={() => toggle("labels", l.id)} />
              <span className="flex-1 rounded-md px-2.5 py-1.5 text-[13px] font-semibold" style={{ background: bg, color: fg }}>
                {l.name}
              </span>
            </label>
          );
        })}
      {pop === "labels" && (
        <form onSubmit={makeLabel} className="flex flex-col gap-2 border-0 border-t border-solid border-border pt-2.5">
          <span className="text-[13px] font-semibold text-ink">{L("ساختن برچسب تازه", "Create a new label")}</span>
          <Input id="new-label" dir="auto" placeholder={L("اسم برچسب", "Label name")} value={newLabel.name} onChange={(e) => setNewLabel({ ...newLabel, name: e.target.value })} />
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={L("رنگ", "Colour")}>
            {NEW_LABEL_COLORS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={newLabel.color === k}
                aria-label={k.replace(/^trello_|_dark$/g, "")}
                onClick={() => setNewLabel({ ...newLabel, color: k })}
                className="h-7 w-11 cursor-pointer rounded-md border-0 p-0"
                style={{ background: LABEL_HEX[k], boxShadow: newLabel.color === k ? "0 0 0 2px #fff, 0 0 0 4px var(--brand, #32515d)" : "none" }}
              />
            ))}
          </div>
          <Button type="submit" disabled={!newLabel.name.trim()}>{L("ساختن و زدن روی کارت", "Create and add to the card")}</Button>
        </form>
      )}
      {pop === "members" &&
        users.map((u) => (
          <label key={u.id} className="flex cursor-pointer items-center gap-2.5 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[var(--orange)]" checked={(card.members || []).includes(u.id)} onChange={() => toggle("members", u.id)} />
            <Avatar user={u} size={26} />
            <span>{u.name}</span>
          </label>
        ))}
      {pop === "dates" && (
        <>
          <label className="flex flex-col gap-1 text-[13px] text-muted">
            {L("شروع", "Start")}
            <ZonedTimeInput id="start-at" value={card.start_at} onChange={(iso) => commit({ start_at: iso })} />
          </label>
          <label className="flex flex-col gap-1 text-[13px] text-muted">
            {L("موعد (آماده تا)", "Due (ready by)")}
            <ZonedTimeInput id="due-at" value={card.due_at} onChange={(iso) => commit({ due_at: iso })} />
          </label>
          {card.due_at && (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[var(--orange)]" checked={!!card.due_complete} onChange={(e) => commit({ due_complete: e.target.checked })} />
              {L("انجام شد", "Mark as done")}
            </label>
          )}
          {(card.start_at || card.due_at) && <span className="text-[13px] text-muted">{pickerNote(toLocalInput(card.due_at || card.start_at))}</span>}
          <span className="text-[13px] text-muted" dir={uiDir()}>{L("زمان انتشار در خود پست تعیین می‌شه.", "The publish time is set in the post.")}</span>
        </>
      )}
      {pop === "links" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            commit({ links });
            setPop("");
          }}
          className="flex flex-col gap-2"
        >
          {LINKS.map(([k, name]) => (
            <label key={k} className="flex flex-col gap-1 text-[13px] text-muted">
              {L(name)}
              <Input id={`link-${k}`} placeholder="https://" value={links[k] || ""} onChange={(e) => setLinks({ ...links, [k]: e.target.value })} />
            </label>
          ))}
          <Button>{L("ذخیرهٔ لینک‌ها", "Save links")}</Button>
        </form>
      )}
      {pop === "move" && (
        <label className="flex flex-col gap-1 text-[13px] text-muted">
          {L("لیست", "List")}
          <select id="card-list" className="h-10 rounded-md border border-solid border-border bg-surface px-2 text-sm text-ink" value={card.list_id} onChange={(e) => (commit({ list_id: e.target.value }), setPop(""))}>
            {board.lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
  const dueTone = due === "late" ? "bg-[#fef2f2] text-[#b91c1c]" : due === "soon" ? "bg-[#fff7ed] text-[#9a3412]" : due === "done" ? "bg-[#f0fdf4] text-[#15803d]" : "bg-[#f1efe9] text-ink";
  const metaLabel = "text-xs font-medium text-muted";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[rgba(9,15,25,0.55)] md:px-3 md:py-10" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="relative flex w-full max-w-[880px] flex-col overflow-hidden bg-[#faf9f6] shadow-[0_24px_60px_rgba(0,0,0,0.3)] max-md:min-h-dvh md:rounded-[14px]" role="dialog" aria-modal="true" aria-label={card.title}>
        <div
          className={`relative bg-cover bg-center ${cover || card.media?.kind === "video" ? "h-[170px] bg-[#1d3038] max-md:h-[200px]" : "h-[72px] max-md:h-[120px]"}`}
          // An inline gradient: Tailwind's gradient utilities need its global reset, which is off.
          style={cover ? { backgroundImage: `url(${cover})` } : card.media?.kind === "video" ? undefined : coverHex ? { background: coverHex } : { backgroundImage: "linear-gradient(135deg, #243b44, #32515d)" }}
        >
          <Button variant="outline" size="icon" className="absolute left-3 top-3 h-9 w-9 rounded-full bg-white/90 md:left-auto md:right-3" onClick={close} aria-label={L("بستن", "Close")}>
            <X />
          </Button>
          {card.media?.kind === "video" && (
            <span className="absolute inset-0 m-auto grid h-10 w-10 place-items-center rounded-full bg-black/55 text-white">
              <Play size={16} fill="currentColor" />
            </span>
          )}
          {fileCount(card.media) > 1 && <span className="absolute bottom-2 left-3 rounded-full bg-black/60 px-2.5 py-0.5 text-xs font-bold text-white">{L(`${fileCount(card.media)} فایل`, `${fileCount(card.media)} files`)}</span>}
        </div>

        <div className="flex flex-col gap-1 px-4 pb-1 pt-4 md:px-7 md:pt-5">
          <textarea
            id="card-title"
            ref={titleRef}
            className={`m-0 w-full resize-none overflow-hidden rounded-md border-0 bg-transparent p-1 text-[22px] font-bold leading-[1.4] text-ink [unicode-bidi:plaintext] focus:bg-surface focus:outline focus:outline-2 focus:outline-primary md:text-2xl ${hasFarsi(title) ? c.fa : ""}`}
            dir="auto"
            rows={1}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={saveTitle}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), e.currentTarget.blur())}
            aria-label={L("عنوان", "Title")}
          />
          <div className="flex items-center gap-2 px-1 text-[13px] text-muted">
            <span className="min-w-0 flex-1 truncate">
              <b className="font-semibold text-ink">{board.name}</b> / <span dir="auto">{list ? list.name : "?"}</span>
            </span>
            <button className="cursor-pointer border-0 bg-transparent p-1 font-[inherit] text-[15px] font-semibold text-primary hover:underline" onClick={() => setPop(pop === "move" ? "" : "move")}>
              {L("جابه‌جایی", "Move")}
            </button>
            <span className="hidden items-center gap-1.5 text-xs md:inline-flex" aria-live="polite">
              {error ? <span className="text-[#b91c1c]">{error}</span> : saving === "saving" ? L("در حال ذخیره…", "Saving…") : saving === "saved" ? <><Check size={13} className="text-[#15803d]" /> {L("ذخیره شد", "Saved")}</> : null}
            </span>
          </div>
          {card.trello && (
            <div className="px-1 text-xs text-muted" dir={uiDir()}>
              {L(`از کارت Trello شمارهٔ ${card.trello.number}:`, `From Trello card #${card.trello.number}:`)}{" "}
              <a className="text-primary" href={card.trello.url} target="_blank" rel="noreferrer">
                {L("باز کردن در Trello ↗", "open in Trello ↗")}
              </a>
              {(card.trello.unmapped || []).length > 0 && <span dir="auto">{L(" · اعضا در آن‌جا: ", " · members there: ")}{card.trello.unmapped.join(", ")}</span>}
            </div>
          )}
          {card.source && (
            <div className="px-1 text-xs text-muted" dir={uiDir()}>
              {card.source.type === "project" ? L("از تدوین ویدیو", "From Video Editing") : L("از تاپیک انجین", "From the Topic Engine")}: <b dir="auto">{card.source.title}</b>
              {card.source.url && (
                <>
                  {" "}
                  <a className="text-primary" href={card.source.url} target="_blank" rel="noreferrer">
                    {L("منبع ↗", "source ↗")}
                  </a>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-4 px-4 pb-6 pt-3 md:grid md:grid-cols-[minmax(0,1fr)_220px] md:gap-6 md:px-7">
          <aside className="relative order-first flex flex-col gap-1.5 rounded-[12px] border border-solid border-border bg-surface p-3 md:order-last md:border-0 md:bg-transparent md:p-0">
            <div className="mb-1 text-[15px] font-semibold text-ink md:text-xs md:font-medium md:text-muted">
              <span className="md:hidden">{L("کارهای سریع", "Quick actions")}</span>
              <span className="hidden md:inline">{L("افزودن به کارت", "Add to card")}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 md:flex md:flex-col md:gap-1.5">
              <SideBtn pop={pop} setPop={setPop} k="members" Icon={Users} label={L("اعضا", "Members")} />
              <SideBtn pop={pop} setPop={setPop} k="labels" Icon={Tag} label={L("برچسب‌ها", "Labels")} />
              <SideBtn pop={pop} setPop={setPop} k="check" Icon={SquareCheck} label={L("چک‌لیست", "Checklist")} onClick={() => document.getElementById("chk-new")?.focus()} />
              <SideBtn pop={pop} setPop={setPop} k="dates" Icon={Clock} label={L("تاریخ‌ها", "Dates")} />
              <SideBtn pop={pop} setPop={setPop} k="links" Icon={Link2} label={L("لینک‌ها", "Links")} />
              <SideBtn pop={pop} setPop={setPop} k="compose" Icon={Pencil} label={onNetworks(card).length ? L("ویرایش پست", "Edit the post") : L("نوشتن پست", "Write the post")} onClick={() => onCompose(boardId, cardId)} />
              <SideBtn pop={pop} setPop={setPop} k="move" Icon={ArrowRight} label={L("جابه‌جایی", "Move")} />
              <SideBtn pop={pop} setPop={setPop} k="copy" Icon={Copy} label={L("کپی کارت", "Copy card")} onClick={copy} />
              <SideBtn pop={pop} setPop={setPop} k="archive" Icon={Archive} label={L("بایگانی", "Archive")} tone="text-[#b91c1c]" onClick={() => window.confirm(L("این کارت بایگانی بشه؟", "Archive this card?")) && action("archive")} />
            </div>
            {popover}
          </aside>

          <div className="flex min-w-0 flex-col gap-6">
            {(people.length > 0 || labels.length > 0 || card.start_at || card.due_at) && (
              <div className="flex flex-wrap gap-x-6 gap-y-3">
                {people.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <span className={metaLabel}>{L("اعضا", "Members")}</span>
                    <div className="flex items-center gap-1">
                      {people.map((u) => (
                        <Avatar key={u.id} user={u} size={30} />
                      ))}
                      <Button variant="outline" size="icon" className="h-[30px] w-[30px] rounded-full border-dashed" onClick={() => setPop("members")} aria-label={L("افزودن عضو", "Add a member")}>
                        <Plus />
                      </Button>
                    </div>
                  </div>
                )}
                {labels.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <span className={metaLabel}>{L("برچسب‌ها", "Labels")}</span>
                    <div className="flex flex-wrap items-center gap-1">
                      {labels.map((l) => {
                        const [bg, fg] = LABEL_TINT[l.color] || LABEL_TINT.gray;
                        return (
                          <span key={l.id} className="rounded-md px-2.5 py-1 text-[13px] font-semibold" style={{ background: bg, color: fg }}>
                            {l.name}
                          </span>
                        );
                      })}
                      <Button variant="secondary" size="icon" className="h-7 w-7" onClick={() => setPop("labels")} aria-label={L("افزودن برچسب", "Add a label")}>
                        <Plus />
                      </Button>
                    </div>
                  </div>
                )}
                {(card.start_at || card.due_at) && (
                  <div className="flex flex-col gap-1.5">
                    <span className={metaLabel}>{L("تاریخ‌ها", "Dates")}</span>
                    <button className={`cursor-pointer rounded-md border-0 px-3 py-1.5 font-[inherit] text-[13px] font-medium ${dueTone}`} onClick={() => setPop("dates")} title={card.due_at ? whenAll(card.due_at) : whenAll(card.start_at)}>
                      {card.start_at ? shortWhen(card.start_at) : ""}
                      {card.start_at && card.due_at ? " – " : ""}
                      {card.due_at ? shortWhen(card.due_at) : ""}
                      {card.due_complete ? L(" · انجام شد", " · done") : due === "late" ? L(" · دیر شده", " · late") : due === "soon" ? L(" · موعدش نزدیکه", " · due soon") : ""}
                    </button>
                  </div>
                )}
              </div>
            )}

            <Section Icon={AlignLeft} title={L("توضیحات", "Description")}>
              {desc === null ? (
                <div
                  className={`cursor-pointer whitespace-pre-wrap rounded-[10px] border border-solid px-3.5 py-3 text-sm leading-relaxed ${card.description ? "border-border bg-surface text-ink" : "min-h-[52px] border-transparent bg-[#efebe3] text-muted"}`}
                  dir="auto"
                  onClick={() => setDesc(card.description || "")}
                  role="button"
                  tabIndex={0}
                >
                  {card.description ? <Linked text={card.description} /> : L("توضیح کامل‌تری اضافه کن: یادداشت، اسکریپت، بریف…", "Add a more detailed description: notes, script, brief…")}
                </div>
              ) : (
                <>
                  <Textarea id="card-desc" dir="auto" autoFocus value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={() => saveDesc()} className="min-h-[140px]" />
                  <div className="flex items-center gap-2">
                    <Button
                      onClick={() => {
                        saveDesc();
                        setDesc(null);
                      }}
                    >
                      {L("ذخیره", "Save")}
                    </Button>
                    <span className="text-xs text-muted">{L("چند ثانیه بعد از نوشتن خودش ذخیره می‌شه.", "Saves by itself a few seconds after you stop typing.")}</span>
                  </div>
                </>
              )}
            </Section>

            <Section Icon={Megaphone} title={L("پست", "Post")}>
              <div className="flex flex-col gap-2.5 rounded-[12px] border border-solid border-border bg-surface p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill status={card.status} />
                  {onNetworks(card).map((n) => (
                    <NetChip key={n.key} k={n.key} state={publishStateOf((card.publish || {})[n.key])} />
                  ))}
                  {card.publish_at && (
                    <span className="inline-flex items-center gap-1 text-[13px] text-muted">
                      <CalendarDays size={13} /> {whenAll(card.publish_at)}
                    </span>
                  )}
                </div>
                {card.channels && card.channels.instagram && card.channels.instagram.on && (
                  // Which Instagram page this goes to, changeable here; a change needs a new approval.
                  <label className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
                    <span className="font-semibold">{L("صفحه اینستاگرام", "Instagram page")}:</span>
                    <b>{IG_ACCOUNTS[igPageOf(card, board.labels)]}</b>
                    <span className="text-muted">({L(...IG_ACCOUNT_NOTES[igPageOf(card, board.labels)])})</span>
                    <select
                      className="rounded-md border border-solid border-border bg-surface px-2 py-1 text-[13px]"
                      value={card.channels.instagram.account || ""}
                      disabled={["published", "publishing"].includes(publishStateOf((card.publish || {}).instagram))}
                      onChange={(e) => commit({ channels: { instagram: { ...card.channels.instagram, account: e.target.value } } })}
                      aria-label={L("عوض کردن صفحه اینستاگرام", "Change the Instagram page")}
                    >
                      <option value="">{L("خودکار", "Automatic")}</option>
                      {Object.entries(IG_ACCOUNTS).map(([k, name]) => (
                        <option key={k} value={k}>{name}</option>
                      ))}
                    </select>
                  </label>
                )}
                {captionOf(card) ? (
                  <p dir="auto" className="m-0 whitespace-pre-wrap text-sm leading-relaxed text-ink">
                    {captionOf(card).slice(0, 320)}
                    {captionOf(card).length > 320 ? "…" : ""}
                  </p>
                ) : (
                  <p className="m-0 text-sm text-muted">{L("هنوز کپشنی نیست.", "No caption yet.")}</p>
                )}
                {card.media && card.media.items && card.media.items.length > 1 && <AlbumEditor items={card.media.items} />}
                <div>
                  <Button onClick={() => onCompose(boardId, cardId)}>
                    <Pencil /> {onNetworks(card).length ? L("ویرایش، زمان‌بندی یا انتشار پست", "Edit the post, schedule or publish") : L("نوشتن پست", "Write the post")}
                  </Button>
                </div>
                <PostFiles boardId={boardId} cardId={cardId} card={card} />
              </div>
            </Section>

            <Section Icon={SquareCheck} title={L("چک‌لیست", "Checklist")}>
              {total > 0 && (
                <div className="flex items-center gap-2.5 text-xs text-muted">
                  <span className="w-8">{Math.round((done / total) * 100)}%</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e5e0d5]">
                    <div className="h-full rounded-full transition-[width]" style={{ width: `${(done / total) * 100}%`, background: done === total ? "#16a34a" : "var(--orange)" }} />
                  </div>
                </div>
              )}
              {(card.checklist || []).map((i, n) => (
                <label key={i.id || n} className="group -mx-1.5 flex cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1 text-sm hover:bg-black/[0.04]">
                  <input id={`chk-${n}`} type="checkbox" className="h-4 w-4 flex-none accent-[var(--orange)]" checked={i.done} onChange={(e) => setCheck(card.checklist.map((x, j) => (j === n ? { ...x, done: e.target.checked } : x)))} />
                  <span dir="auto" className={`min-w-0 flex-1 ${i.done ? "text-muted line-through" : ""}`}>
                    {i.text}
                  </span>
                  <Button type="button" variant="ghost" size="sm" className="h-7 w-7 p-0 opacity-0 group-hover:opacity-100 max-md:opacity-100" onClick={(e) => (e.preventDefault(), setCheck(card.checklist.filter((_, j) => j !== n)))} aria-label={L("حذف مورد", "Remove item")}>
                    <X />
                  </Button>
                </label>
              ))}
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!item.trim()) return;
                  setCheck([...(card.checklist || []), { text: item.trim(), done: false }]);
                  setItem("");
                }}
              >
                <Input id="chk-new" className="flex-1" dir="auto" placeholder={L("افزودن یک مورد", "Add an item")} value={item} onChange={(e) => setItem(e.target.value)} />
                <Button variant="outline">{L("افزودن", "Add")}</Button>
              </form>
            </Section>

            {Object.keys(card.links || {}).length > 0 && (
              <Section Icon={Link2} title={L("لینک‌ها", "Links")}>
                <div className="flex flex-wrap gap-2">
                  {LINKS.filter(([k]) => card.links[k]).map(([k, name]) => (
                    <a key={k} className="rounded-md bg-primary-soft px-3 py-1.5 text-[13px] font-semibold text-primary-deep no-underline" href={card.links[k]} target="_blank" rel="noreferrer">
                      {L(name)} ↗
                    </a>
                  ))}
                </div>
              </Section>
            )}

            {(card.attachments || []).length > 0 && (
              <Section Icon={Paperclip} title={L(`پیوست‌ها (${card.attachments.length})`, `Attachments (${card.attachments.length})`)}>
                <div className="flex flex-col gap-1.5">
                  {card.attachments.map((a) => (
                    <a key={a.id} href={a.url} target="_blank" rel="noreferrer" className="flex items-center gap-2.5 rounded-lg border border-solid border-border bg-surface px-3 py-2 text-sm text-ink no-underline hover:border-primary">
                      <span className="grid h-8 w-8 flex-none place-items-center rounded-md bg-[#efebe3] text-[10px] font-bold uppercase text-muted">{a.kind === "file" ? L("فایل", "file") : L("لینک", "link")}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium" dir="auto">
                          {a.name}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {hostOf(a.url)}
                          {a.kind === "file" ? L(" · ذخیره در Trello", " · stored on Trello") : ""}
                        </span>
                      </span>
                    </a>
                  ))}
                </div>
              </Section>
            )}

            <Section Icon={MessageSquare} title={L("فعالیت", "Activity")}>
              <form onSubmit={addComment} className="flex items-center gap-2.5">
                <Avatar user={me || { name: L("من", "Me") }} size={30} />
                <Input id="comment" className="flex-1" dir="auto" placeholder={L("یک نظر بنویس…", "Write a comment…")} value={comment} onChange={(e) => setComment(e.target.value)} />
                <Button variant="outline" disabled={!comment.trim()}>
                  {L("ارسال", "Send")}
                </Button>
              </form>
              {[...comments].reverse().map((m) =>
                m.type === "comment" ? (
                  <div key={m.id} className="flex items-start gap-2.5">
                    <Avatar user={person(m.by)} size={30} />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-muted">
                        <b className="text-ink">{person(m.by).name}</b> · {shortWhen(new Date(m.at).toISOString())}
                      </div>
                      <div className="mt-1 whitespace-pre-wrap break-words rounded-lg border border-solid border-border bg-surface px-3 py-2 text-sm" dir="auto">
                        <Linked text={m.text} />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="flex items-start gap-2.5">
                    <Avatar user={person(m.by)} size={30} />
                    <div className="pt-1.5 text-[13px] leading-snug text-muted">
                      <b className="text-ink">{person(m.by).name}</b> {m.text} · {shortWhen(new Date(m.at).toISOString())}
                    </div>
                  </div>
                )
              )}
            </Section>
            <div className="text-xs text-muted md:hidden" aria-live="polite">
              {error ? <span className="text-[#b91c1c]">{error}</span> : saving === "saving" ? L("در حال ذخیره…", "Saving…") : saving === "saved" ? L("همهٔ تغییرها ذخیره شد", "All changes saved") : ""}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function calApi(path, opts) {
  return apiAt("/api/calendar", path, opts);
}

// ---- pickers and settings -----------------------------------------------------------------------

function SourcePicker({ sources, admin, onPick, onClose }) {
  const [q, setQ] = useState("");
  const match = (t) => !q || String(t || "").toLowerCase().includes(q.toLowerCase());
  return (
    <div className={c.modalBg} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={c.modal} style={{ width: "min(640px, 100%)" }}>
        <div className={c.bar}>
          <strong className={c.grow}>{L("افزودن کارت از یک موضوع یا ویدیو", "Add a card from a topic or a video")}</strong>
          <button className={`${c.btn} ${c.ghost}`} onClick={onClose} aria-label={L("بستن", "Close")}>
            ✕
          </button>
        </div>
        <input id="pick-q" className={c.input} placeholder={L("جستجو", "Search")} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <div className={c.picker}>
          {sources.videos.filter((v) => match(v.title)).map((v) => (
            <button key={v.id} className={c.pickItem} onClick={() => onPick({ type: "project", key: v.id, title: v.title, url: v.url }, v)}>
              <b dir="auto">🎬 {v.title}</b>
              <span className={c.muted}>{L(`ویدیوی تأییدشده، نسخهٔ ${v.version}`, `Approved video, version ${v.version}`)}{v.topic ? ` · ${v.topic}` : ""}</span>
            </button>
          ))}
          {admin &&
            sources.topics.filter((t) => match(t.title) || match(t.title_fa)).map((t) => (
              <button key={t.key} className={c.pickItem} onClick={() => onPick({ type: "topic", key: t.key, title: t.title, url: t.url })}>
                <b dir="auto">{t.title}</b>
                {t.title_fa && t.title_fa !== t.title && <span className={c.rtl} dir="rtl">{t.title_fa}</span>}
                <span className={c.muted}>{L("موضوع", "Topic")} · {L(TOPIC_STATUS[t.status] || [t.status, t.status])}{t.has.length ? L(` · دارد: ${t.has.map((k) => L(MADE_NAMES[k] || [k, k])).join("، ")}`, ` · has ${t.has.map((k) => L(MADE_NAMES[k] || [k, k])).join(", ")}`) : ""}</span>
              </button>
            ))}
          {!sources.videos.length && !(admin && sources.topics.length) && <p className={c.muted} dir={uiDir()}>{L("هنوز چیزی برای افزودن نیست: ویدیوهای تأییدشده و موضوع‌های تاپیک انجین این‌جا می‌آیند.", "Nothing to add yet: approved videos and Topic Engine topics appear here.")}</p>}
        </div>
      </div>
    </div>
  );
}

// The board's archived cards (Nov 10 2026: the cards older than six months were moved there): search,
// read the date and who archived it, and put one back on the board.
function ArchivePanel({ board, onRestored, onClose }) {
  const [q, setQ] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [more, setMore] = useState(0);
  const lists = new Map((board.lists || []).map((l) => [l.id, l.name]));
  useEffect(() => {
    let gone = false;
    const t = setTimeout(() => {
      calApi(`/boards/${board.id}/archive?q=${encodeURIComponent(q)}&offset=${more}`)
        .then((d) => !gone && setData((prev) => (more && prev ? { ...d, cards: [...prev.cards, ...d.cards] } : d)))
        .catch((e) => !gone && setError(e.message));
    }, 250);
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [q, more, board.id]);
  const restore = async (card) => {
    setBusy(card.id);
    setError("");
    try {
      await calApi(`/boards/${board.id}/archive`, { method: "POST", body: { card_id: card.id } });
      setData((d) => ({ ...d, total: d.total - 1, cards: d.cards.filter((x) => x.id !== card.id) }));
      onRestored();
    } catch (e) {
      setError(e.message);
    }
    setBusy("");
  };
  return (
    <div className={c.modalBg} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={c.modal} style={{ width: "min(640px, 100%)" }}>
        <div className={c.bar}>
          <strong className={c.grow}>{L("کارت‌های بایگانی‌شده", "Archived cards")}{data ? ` · ${data.total}` : ""}</strong>
          <button className={`${c.btn} ${c.ghost}`} onClick={onClose} aria-label={L("بستن", "Close")}>
            ✕
          </button>
        </div>
        <input className={c.input} placeholder={L("جستجو در عنوان و متن", "Search the title and text")} value={q} onChange={(e) => { setQ(e.target.value); setMore(0); }} autoFocus />
        {error && <div className={c.note}>{error}</div>}
        {!data && !error && <p className={c.muted}>{L("در حال خواندن…", "Loading…")}</p>}
        <div className={c.picker}>
          {data && data.cards.map((k) => (
            <div key={k.id} className={c.pickItem} style={{ display: "flex", alignItems: "center", gap: 10, cursor: "default" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b dir="auto" style={{ display: "block" }}>{k.title || L("(بی‌عنوان)", "(untitled)")}</b>
                <span className={c.muted} dir={uiDir()}>
                  {lists.get(k.list_id) || ""}
                  {k.archived_at ? " · " + L("بایگانی ", "archived ") + new Date(k.archived_at).toLocaleDateString(dateLocale(), { year: "numeric", month: "short", day: "numeric" }) : ""}
                  {k.archived_by_name ? " · " + k.archived_by_name : ""}
                  {k.why ? " · " + L("قدیمی‌تر از ۶ ماه", "older than 6 months") : ""}
                </span>
              </div>
              <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => restore(k)}>
                {busy === k.id ? L("…", "…") : L("برگردوندن", "Restore")}
              </Button>
            </div>
          ))}
          {data && !data.cards.length && <p className={c.muted} dir={uiDir()}>{q ? L("چیزی پیدا نشد.", "Nothing found.") : L("بایگانی خالیه.", "The archive is empty.")}</p>}
        </div>
        {data && data.cards.length < data.total && (
          <Button type="button" variant="outline" onClick={() => setMore(data.cards.length)}>{L("بیشتر", "Show more")}</Button>
        )}
      </div>
    </div>
  );
}

// A new access token for one Instagram page, pasted here instead of in Render (Dec 15 2026: Meta cut
// @sugimoto.visa's session after a password change and every post to it failed). The server checks it
// opens that very page before keeping it (/api/calendar/instagram-token).
function IgTokenForm({ s = {} }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState("alt");
  const [token, setToken] = useState("");
  const [state, setState] = useState(null); // null | { busy } | { ok } | { error }
  const save = async () => {
    setState({ busy: true });
    try {
      const d = await calApi("/instagram-token", { method: "POST", body: { page, token } });
      setState({ ok: L(`وصل شد: @${d.username}. پست‌های ناموفق رو با «دوباره امتحان کن» بفرست.`, `Connected: @${d.username}. Send the failed posts again with «Try again».`) });
      setToken("");
    } catch (e) {
      setState({ error: String(e.message || e) });
    }
  };
  // Sign in with Instagram (Dec 19 2026: Meta's token pop-up stayed blank in Safari).
  const signIn = (
    <div dir={uiDir()} style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
      {s.login ? (
        <>
          <span className={c.muted}>{L("ورود با اینستاگرام: پیج رو انتخاب کن، با همون پیج وارد شو، توکن خودش ذخیره می‌شه.", "Sign in with Instagram: pick the page, sign in as that page, and its token is saved by itself.")}</span>
          <div className={c.bar}>
            <select className={c.select} value={page} onChange={(e) => setPage(e.target.value)}>
              {Object.entries(IG_ACCOUNTS).map(([k, h]) => (
                <option key={k} value={k}>{h}</option>
              ))}
            </select>
            <a className={`${c.btn} ${c.primary}`} href={`/api/calendar/connect/instagram?page=${page}`}>{L("ورود با اینستاگرام", "Sign in with Instagram")}</a>
          </div>
        </>
      ) : (
        <span className={c.muted}>{L("برای «ورود با اینستاگرام» (بدون پنجرهٔ متا): IG_APP_ID و IG_APP_SECRET رو در Render بذار. هر دو بالای صفحهٔ «API setup with Instagram login» در داشبورد اپ هستن.", "For «Sign in with Instagram» (no Meta pop-up): set IG_APP_ID and IG_APP_SECRET on Render. Both are at the top of «API setup with Instagram login» in the app's dashboard.")}</span>
      )}
      {s.login_redirect && (
        <span className={c.muted} style={{ wordBreak: "break-all" }}>
          {L("این نشانی باید در «Set up Instagram business login» ← OAuth redirect URIs ثبت باشه: ", "Register this address under «Set up Instagram business login» → OAuth redirect URIs: ")}
          <code dir="ltr" style={{ userSelect: "all", color: "var(--text)" }}>{s.login_redirect}</code>
        </span>
      )}
    </div>
  );
  if (!open) {
    return (
      <div>
        {signIn}
        <button className={c.btn} style={{ marginTop: 6 }} onClick={() => setOpen(true)}>{L("گذاشتن توکن تازه برای یک پیج", "Paste a new token for a page")}</button>
      </div>
    );
  }
  return (
    <div dir={uiDir()} style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}>
      <span className={c.muted}>
        {L("وقتی اینستاگرام اتصال یک پیج رو قطع کرده (مثلاً بعد از عوض شدن رمز): در developers.facebook.com اپ رو باز کن ← Instagram ← API setup with Instagram login ← Generate access tokens، با همون پیج وارد شو، توکن رو کپی کن و اینجا بذار.",
          "When Instagram has cut a page's connection (for example after a password change): open the app at developers.facebook.com → Instagram → API setup with Instagram login → Generate access tokens, sign in as that page, copy the token and paste it here.")}
      </span>
      <select className={c.select} value={page} onChange={(e) => setPage(e.target.value)}>
        {Object.entries(IG_ACCOUNTS).map(([k, h]) => (
          <option key={k} value={k}>{h} · {L(...IG_ACCOUNT_NOTES[k])}</option>
        ))}
      </select>
      <textarea className={c.textarea} data-no-voice rows={3} dir="ltr" value={token} onChange={(e) => setToken(e.target.value)} placeholder={L("توکن دسترسی", "Access token")} style={{ fontFamily: "monospace", fontSize: 12 }} />
      <div className={c.bar}>
        <button className={`${c.btn} ${c.primary}`} disabled={!token.trim() || (state && state.busy)} onClick={save}>
          {state && state.busy ? L("در حال بررسی…", "Checking…") : L("بررسی و ذخیره", "Check and save")}
        </button>
        <button className={`${c.btn} ${c.ghost}`} onClick={() => (setOpen(false), setState(null))}>{L("بستن", "Close")}</button>
      </div>
      {state && state.ok && <span className={c.ok} style={{ padding: "4px 8px", borderRadius: 6 }}>{state.ok}</span>}
      {state && state.error && <span style={{ color: "#b42318" }}>{state.error}</span>}
    </div>
  );
}

function ChannelsPanel({ channels, settings, onClose }) {
  return (
    <div className={c.modalBg} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={c.modal} style={{ width: "min(640px, 100%)" }}>
        <div className={c.bar}>
          <strong className={c.grow}>{L("کانال‌های انتشار", "Publishing channels")}</strong>
          <button className={`${c.btn} ${c.ghost}`} onClick={onClose} aria-label={L("بستن", "Close")}>
            ✕
          </button>
        </div>
        {settings.dry_run && <div className={c.note} dir={uiDir()}>{L("حالت آزمایشی روشنه: انتشار فقط وانمود می‌کنه (CALENDAR_DRY_RUN). وضعیت زیر وضعیت واقعیه.", "Test mode is on: publishing only pretends (CALENDAR_DRY_RUN). The state below is the real one.")}</div>}
        {!settings.platform_posting ? (
          <div className={c.note} dir={uiDir()}>{L("فعلاً پست کردن در شبکه‌ها خاموشه. پست آماده با دانلود یا Google Drive از برنامه بیرون می‌ره. بعد از آزمایش اطلاعات ورود زیر، با CALENDAR_PLATFORM_POSTING روشن می‌شه.", "Posting to the networks is switched off for now. A finished post leaves the app by download or Google Drive. Posting is turned on with CALENDAR_PLATFORM_POSTING after the credentials below are tested.")}</div>
        ) : (
          !settings.autopublish && <div className={c.muted} dir={uiDir()}>{L("ساعت انتشار خاموشه (CALENDAR_AUTOPUBLISH): کارت‌های تأییدشده فقط با «انتشار همین الان» منتشر می‌شن.", "The publishing clock is off (CALENDAR_AUTOPUBLISH): approved cards go out only with “Publish now”.")}</div>
        )}
        {CH.map(([k]) => {
          const s = channels[k] || {};
          const name = netName(k);
          return (
            <div key={k} className={c.channel}>
              <div className={c.bar}>
                <b className={c.grow}>{name}</b>
                <span className={`${c.badge} ${s.connected ? c.ok : c.warn}`}>{s.connected ? L("وصل", "connected") : L("وصل نیست", "not connected")}</span>
                {s.connect && (
                  <a className={c.btn} href={`/api/calendar/connect/${k}`}>
                    {s.connected ? L("اتصال دوباره", "Reconnect") : L("اتصال", "Connect")}
                  </a>
                )}
              </div>
              <span className={c.muted}>{s.detail}</span>
              {k === "instagram" && <IgTokenForm s={s} />}
              {s.redirect && !s.connected && (
                <span className={c.muted} style={{ wordBreak: "break-all" }} dir={uiDir()}>
                  {L(`نشانی بازگشت که باید دقیقاً همین‌طور در تنظیمات توسعه‌دهندهٔ ${name} ثبت بشه: `, `Return address to register in the ${name} developer settings, exactly: `)}<code dir="ltr" style={{ userSelect: "all", color: "var(--text)" }}>{s.redirect}</code>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BoardSettings({ board, onSave, onClose }) {
  const [lists, setLists] = useState(board.lists.map((l) => ({ ...l })));
  const [labels, setLabels] = useState(board.labels.map((l) => ({ ...l })));
  const [error, setError] = useState("");
  const save = async () => {
    try {
      await onSave({ lists, labels });
      onClose();
    } catch (e) {
      setError(e.message);
    }
  };
  const move = (i, d) => {
    const n = [...lists];
    const [x] = n.splice(i, 1);
    n.splice(i + d, 0, x);
    setLists(n);
  };
  return (
    <div className={c.modalBg} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={c.modal} style={{ width: "min(640px, 100%)" }}>
        <strong>{L(`لیست‌ها و برچسب‌های ${board.name}`, `Lists and labels of ${board.name}`)}</strong>
        <div className={c.section}>
          <h3>{L("لیست‌ها", "Lists")}</h3>
          {lists.map((l, i) => (
            <div key={l.id || i} className={c.bar}>
              <input id={`list-${i}`} className={`${c.input} ${c.grow}`} value={l.name} onChange={(e) => setLists(lists.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <select id={`role-${i}`} className={c.select} value={l.role || ""} onChange={(e) => setLists(lists.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)))} title={L("کارت‌های تأییدشده به لیست «تأییدشده‌ها این‌جا» می‌روند و کارت‌هایی که کامل منتشر شده‌اند به لیست «منتشرشده‌ها این‌جا»", "Approved cards move to the 'scheduled' list; fully published cards to the 'published' list")}>
                <option value="">{L("معمولی", "Normal")}</option>
                <option value="scheduled">{L("تأییدشده‌ها این‌جا", "Approved goes here")}</option>
                <option value="published">{L("منتشرشده‌ها این‌جا", "Published goes here")}</option>
              </select>
              <button className={c.btn} disabled={i === 0} onClick={() => move(i, -1)} aria-label={L("بالا", "Move up")}>
                ↑
              </button>
              <button className={c.btn} disabled={i === lists.length - 1} onClick={() => move(i, 1)} aria-label={L("پایین", "Move down")}>
                ↓
              </button>
              <button className={`${c.btn} ${c.danger}`} onClick={() => setLists(lists.filter((_, j) => j !== i))} aria-label={L("حذف لیست", "Remove list")}>
                ✕
              </button>
            </div>
          ))}
          <div>
            <button className={c.btn} onClick={() => setLists([...lists, { name: L("لیست جدید", "New list"), role: "" }])}>
              {L("+ افزودن لیست", "+ Add a list")}
            </button>
          </div>
        </div>
        <div className={c.section}>
          <h3>{L("برچسب‌ها", "Labels")}</h3>
          {labels.map((l, i) => (
            <div key={l.id || i} className={c.bar}>
              <span className={c.label} style={{ background: COLORS[l.color] }}>
                {l.name || L("برچسب", "label")}
              </span>
              <input id={`label-${i}`} className={`${c.input} ${c.grow}`} value={l.name} onChange={(e) => setLabels(labels.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <select id={`color-${i}`} className={c.select} value={l.color} onChange={(e) => setLabels(labels.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))}>
                {Object.keys(COLORS).map((k) => (
                  <option key={k} value={k}>
                    {colorName(k)}
                  </option>
                ))}
              </select>
              <button className={`${c.btn} ${c.danger}`} onClick={() => setLabels(labels.filter((_, j) => j !== i))} aria-label={L("حذف برچسب", "Remove label")}>
                ✕
              </button>
            </div>
          ))}
          <div>
            <button className={c.btn} onClick={() => setLabels([...labels, { name: "", color: "gray" }])}>
              {L("+ افزودن برچسب", "+ Add a label")}
            </button>
          </div>
        </div>
        {error && <div className={c.error}>{error}</div>}
        <div className={c.bar}>
          <button className={`${c.btn} ${c.primary}`} onClick={save}>
            {L("ذخیره", "Save")}
          </button>
          <button className={c.btn} onClick={onClose}>
            {L("انصراف", "Cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- page ---------------------------------------------------------------------------------------

const VIEWS = [
  ["month", ["ماه", "Month"]],
  ["week", ["هفته", "Week"]],
  ["day", ["روز", "Day"]],
];

function Calendar({ user }) {
  const q = useSearchParams();
  const admin = user.role === "admin";
  const [boards, setBoards] = useState([]);
  const [data, setData] = useState({}); // board id -> { board, users, channels, settings, me }
  const [market, setMarket] = useState("all");
  const [view, setView] = useState("month");
  const phone = useNarrow(900);
  const [sheet, setSheet] = useState(""); // phone: "posts" | "more"
  const [nets, setNets] = useState([]); // network filter, empty = all
  const [labelFilter, setLabelFilter] = useState("");
  const [mine, setMine] = useState(false);
  const [open, setOpen] = useState(null); // planning card { bid, id }
  const [compose, setCompose] = useState(null); // { bid, id, start }
  const [panel, setPanel] = useState("");
  const [sources, setSources] = useState({ topics: [], videos: [] });
  const [error, setError] = useState("");
  const busy = useRef(0);

  useEffect(() => {
    try {
      setView(localStorage.getItem("cal-view2") || "month");
    } catch (_) {}
    calApi("/boards").then((d) => setBoards(d.boards)).catch((e) => setError(e.message));
    calApi("/sources").then(setSources).catch(() => {});
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("cal-view2", view);
    } catch (_) {}
  }, [view]);

  const load = useCallback(async () => {
    if (!boards.length) return;
    try {
      const all = await Promise.all(boards.map((b) => calApi(`/boards/${b.id}`)));
      if (busy.current === 0) setData(Object.fromEntries(all.map((d) => [d.board.id, d])));
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }, [boards]);
  useEffect(() => {
    load();
    const t = setInterval(() => !open && !compose && load(), 20000);
    return () => clearInterval(t);
  }, [load, open, compose]);

  // Opened from a topic ("Open in calendar"): show that post in the composer once its board is in.
  const deep = useRef(false);
  useEffect(() => {
    const cid = q.get("card");
    if (deep.current || !cid || !Object.keys(data).length) return;
    const found = Object.values(data).find((d) => d.board.cards.some((x) => x.id === cid));
    if (!found) return;
    deep.current = true;
    setCompose({ bid: found.board.id, id: cid });
  }, [q, data]);

  const first = boards[0] && data[boards[0].id];
  const one = market !== "all" && data[market] ? data[market] : null;
  const planBoard = one || first;
  const allCards = Object.values(data).flatMap((d) => {
    const byId = new Map((d.board.labels || []).map((l) => [l.id, l]));
    return d.board.cards.map((x) => {
      const ls = (x.labels || []).map((id) => byId.get(id)).filter(Boolean);
      return { ...x, board_id: d.board.id, board_name: d.board.name, label_hex: ls.map((l) => LABEL_HEX[l.color] || LABEL_HEX.gray), label_names: ls.map((l) => l.name || "") };
    });
  });
  const cards = allCards.filter(
    (x) =>
      (market === "all" || x.board_id === market) &&
      (!nets.length || onNetworks(x).some((n) => nets.includes(n.key))) &&
      (!labelFilter || (x.labels || []).includes(labelFilter)) &&
      (!mine || (x.members || []).includes(user.id) || x.created_by === user.id)
  );
  const counts = Object.fromEntries(LIST_TABS.map(([k]) => [k, cards.filter((x) => inTab(x, k)).length]));

  // Optimistic: the post moves at once; the server write follows and a failure reloads.
  const move = async (card, fields) => {
    setData((d) => {
      const b = d[card.board_id].board;
      return { ...d, [card.board_id]: { ...d[card.board_id], board: { ...b, cards: b.cards.map((x) => (x.id === card.id ? { ...x, ...fields } : x)) } } };
    });
    busy.current++;
    try {
      await calApi(`/boards/${card.board_id}/cards/${card.id}`, { method: "PATCH", body: fields });
    } catch (e) {
      setError(e.message);
    } finally {
      busy.current--;
      load();
    }
  };
  const add = async (bid, listId, title, extra = {}) => {
    try {
      const { card } = await calApi(`/boards/${bid}/cards`, { method: "POST", body: { title, list_id: listId, ...extra } });
      await load();
      return card;
    } catch (e) {
      setError(e.message);
    }
  };
  // Throws on a refusal so the list menu can show the reason where the person is looking.
  const listOp = async (body) => {
    const r = await calApi(`/boards/${planBoard.board.id}/lists`, { method: "POST", body });
    await load();
    return r;
  };
  const quick = async (card, action) => {
    let note = "";
    if (action === "reject") {
      note = window.prompt(L("چه چیزی باید عوض بشه؟ (همراه پست برای تیم فرستاده می‌شه)", "What should change? (sent to the team with the post)"));
      if (note === null) return;
    }
    try {
      await calApi(`/boards/${card.board_id}/cards/${card.id}/action`, { method: "POST", body: { action, note } });
      await load();
    } catch (e) {
      setError(e.message);
    }
  };
  const fromSource = async (source, video) => {
    setPanel("");
    const b = planBoard.board;
    const card = await add(b.id, b.lists[0].id, source.title, {
      source,
      ...(video ? { media: { kind: "video", url: video.url, project_id: video.id } } : {}),
    });
    if (card) setOpen({ bid: b.id, id: card.id });
  };
  const openPost = (card) => setCompose({ bid: card.board_id, id: card.id });
  const newPost = (start) => setCompose({ bid: market !== "all" ? market : boards[0]?.id, id: "", start: typeof start === "string" ? start : "" });
  const planFilter = useCallback(
    (card) => (!labelFilter || (card.labels || []).includes(labelFilter)) && (!mine || (card.members || []).includes(user.id)),
    [labelFilter, mine, user.id]
  );
  const ready = boards.length > 0 && boards.every((b) => data[b.id]);

  const NAV_ICON = { month: CalendarDays, week: CalendarCheck, day: CalendarCheck, "list-draft": FilePen, "list-pending": Hourglass, "list-scheduled": CalendarCheck, "list-published": CheckCircle2, "list-failed": AlertCircle, board: Columns3 };
  const NavItem = ({ v, label, n }) => (
    <button className={`${p.nav} ${view === v ? p.on : ""}`} onClick={() => setView(v)}>
      {NAV_ICON[v] && React.createElement(NAV_ICON[v], { size: 16, className: p.navIcon, "aria-hidden": true })}
      <span className={p.navLabel}>{label}</span>
      {n !== undefined && <span className={`${p.n} ${v === "list-pending" && n > 0 ? p.nWait : ""}`}>{n}</span>}
    </button>
  );

  // On a phone the left navigation becomes a bottom tab bar (as in Trello's app): the main places
  // one tap away, the rest in a sheet, instead of a strip of cut-off pills.
  const phoneSheetItems = sheet === "posts"
    ? LIST_TABS.map(([k, label]) => ({ key: "list-" + k, label: L(label), n: counts[k], onClick: () => setView("list-" + k) }))
    : [
        { key: "source", label: L("از یک موضوع یا ویدیو", "From a topic or video"), onClick: () => setPanel("source") },
        { key: "channels", label: L("کانال‌ها", "Channels"), onClick: () => setPanel("channels") },
        { key: "archive", label: L("کارت‌های بایگانی‌شده", "Archived cards"), onClick: () => setPanel("archive") },
        ...(admin ? [{ key: "settings", label: L("لیست‌ها و برچسب‌ها", "Lists and labels"), onClick: () => setPanel("settings") }] : []),
      ];
  const tab = (k, icon, label, on, onClick, disabled) => (
    <button key={k} className={`${p.tabItem} ${on ? p.tabOn : ""}`} onClick={onClick} disabled={disabled} aria-current={on ? "page" : undefined}>
      <span className={p.tabIcon} aria-hidden>{icon}</span>
      <span>{label}</span>
    </button>
  );

  return (
    <div className={p.shell}>
      {phone && (
        <>
          <nav className={p.tabBar} aria-label={L("تقویم محتوا", "Content calendar")}>
            {tab("month", <CalendarDays size={22} />, L("ماه", "Month"), view === "month" || view === "week" || view === "day", () => setView("month"))}
            {tab("posts", <ListIcon size={22} />, L("پست‌ها", "Posts"), view.startsWith("list-"), () => setSheet(sheet === "posts" ? "" : "posts"))}
            <button className={p.tabNew} onClick={() => setSheet("start")} disabled={!ready} aria-label={L("پست جدید", "New post")}>
              <Plus size={26} aria-hidden />
            </button>
            {tab("board", <Columns3 size={22} />, L("برد", "Board"), view === "board", () => setView("board"))}
            {tab("more", <MenuIcon size={22} />, L("بیشتر", "More"), false, () => setSheet(sheet === "more" ? "" : "more"), !ready)}
          </nav>
          {sheet && sheet !== "start" && (
            <div className={p.sheetBg} onClick={() => setSheet("")}>
              <div className={p.sheet} onClick={(e) => e.stopPropagation()} role="menu">
                <div className={p.sheetHandle} aria-hidden />
                <div className={p.sheetTitle}>{sheet === "posts" ? L("پست‌ها", "Posts") : L("بیشتر", "More")}</div>
                {phoneSheetItems.map((it) => (
                  <button
                    key={it.key}
                    role="menuitem"
                    className={`${p.sheetItem} ${view === it.key ? p.sheetOn : ""}`}
                    onClick={() => {
                      setSheet("");
                      it.onClick();
                    }}
                  >
                    <span>{it.label}</span>
                    {it.n !== undefined && <span className={p.n}>{it.n}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      {/* "+" first asks where the post comes from: written here, or made in the Topic Engine. */}
      {sheet === "start" && (
        <div className={`${p.sheetBg} ${p.startBg}`} onClick={() => setSheet("")}>
          <div className={`${p.sheet} ${p.startSheet}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={L("شروع یک پست", "Start a post")}>
            <div className={p.sheetHandle} aria-hidden />
            <div className={p.startTitle}>{L("از کجا شروع کنیم؟", "How do you want to start?")}</div>
            {[
              ["scratch", Pencil, L("پست جدید از صفر", "New post from scratch"), L("کپشن را خودت بنویس و فایل‌ها را خودت اضافه کن.", "Write the caption and add the files yourself."), () => newPost()],
              ["made", Newspaper, L("استفاده از چیزی که در تاپیک انجین ساخته شده", "Use something made in the Topic Engine"), L("کاروسل، استوری، ویدیو، مقاله یا اسکریپتی که قبلاً ساختی.", "A carousel, story, video, article or script you already made."), () => setPanel("source")],
              ["engine", Rocket, L("ساختن چیزی تازه در تاپیک انجین", "Make something new in the Topic Engine"), L("آن‌جا یک موضوع انتخاب کن و کاروسل، استوری یا ویدیو بساز، بعد بفرستش این‌جا.", "Pick a topic there and make a carousel, story or video, then send it here."), () => (window.location.href = "/")],
            ].map(([key, Icon, title, sub, go]) => (
              <button
                key={key}
                dir={uiDir()}
                className={p.startItem}
                onClick={() => {
                  setSheet("");
                  go();
                }}
              >
                <span className={p.startIcon} aria-hidden><Icon size={20} /></span>
                <span className={p.startText}>
                  <b>{title}</b>
                  <span>{sub}</span>
                </span>
                <span className={p.startGo} aria-hidden>{isFa() ? "‹" : "›"}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <nav className={p.side} aria-label={L("تقویم محتوا", "Content calendar")} hidden={phone}>
        <button className={p.newPost} onClick={() => setSheet("start")} disabled={!ready}>
          <Plus size={16} aria-hidden /> {L("پست جدید", "New post")}
        </button>
        <div className={p.navHead}>{L("انتشار", "Publishing")}</div>
        {VIEWS.map(([v, label]) => (
          <NavItem key={v} v={v} label={L(label)} />
        ))}
        <div className={p.navHead}>{L("پست‌ها", "Posts")}</div>
        {LIST_TABS.map(([k, label]) => (
          <NavItem key={k} v={"list-" + k} label={L(label)} n={counts[k]} />
        ))}
        <div className={p.navHead}>{L("برنامه‌ریزی", "Planning")}</div>
        <NavItem v="board" label={L("برد", "Board")} />
        <button className={p.nav} onClick={() => setPanel("source")} disabled={!ready}>
          <Newspaper size={16} className={p.navIcon} aria-hidden />
          <span className={p.navLabel}>{L("از یک موضوع یا ویدیو", "From a topic or video")}</span>
        </button>
        <div className={p.navHead}>{L("تنظیمات", "Settings")}</div>
        <button className={p.nav} onClick={() => setPanel("channels")} disabled={!ready}>
          <Radio size={16} className={p.navIcon} aria-hidden />
          <span className={p.navLabel}>{L("کانال‌ها", "Channels")}</span>
        </button>
        <button className={p.nav} onClick={() => setPanel("archive")} disabled={!ready}>
          <Archive size={16} className={p.navIcon} aria-hidden />
          <span className={p.navLabel}>{L("کارت‌های بایگانی‌شده", "Archived cards")}</span>
        </button>
        {admin && (
          <button className={p.nav} onClick={() => setPanel("settings")} disabled={!ready}>
            <SlidersHorizontal size={16} className={p.navIcon} aria-hidden />
            <span className={p.navLabel}>{L("لیست‌ها و برچسب‌ها", "Lists and labels")}</span>
          </button>
        )}
      </nav>

      <div className={p.main}>
        {q.get("connected") && <div className={c.note}>{q.get("connected")}</div>}
        <div className={c.bar}>
          <h1 className="m-0 text-[22px] font-semibold tracking-tight text-ink">{L("تقویم محتوا", "Content calendar")}</h1>
          <span className={c.grow} />
          {first && first.settings.dry_run && <span className={`${c.badge} ${c.warn}`} dir={uiDir()} style={{ display: "inline-block", maxWidth: "100%" }}>{L("حالت آزمایشی: هیچ چیز واقعاً پست نمی‌شه", "Test mode: nothing is really posted")}</span>}
          {first && !first.settings.platform_posting && <span className={`${c.badge} ${c.warn}`} dir={uiDir()} style={{ display: "inline-block", maxWidth: "100%" }}>{L("پست در شبکه‌ها خاموشه: دانلود کن یا در Drive ذخیره کن", "Posting to networks is off: download or save to Drive")}</span>}
        </div>
        {view !== "board" ? (
          <div className={c.bar}>
            <span className={c.muted}>{L("شبکه‌ها", "Networks")}</span>
            {NETWORKS.map((n) => {
              const sel = nets.includes(n.key);
              return (
                <button key={n.key} className={`${c.chip} ${sel ? c.on : ""}`} style={sel ? { background: n.color } : undefined} onClick={() => setNets(sel ? nets.filter((x) => x !== n.key) : [...nets, n.key])}>
                  {netName(n.key)}
                </button>
              );
            })}
            {planBoard && (
              <select id="label-filter-cal" className={c.select} value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)} aria-label={L("فیلتر بر اساس برچسب", "Filter by label")}>
                <option value="">{L("همهٔ برچسب‌ها", "All labels")}</option>
                {planBoard.board.labels.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            )}
            <label className={c.muted} style={{ display: "flex", gap: 6, alignItems: "center", marginLeft: 8 }}>
              <input id="mine" type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> {L("فقط مال من", "Only mine")}
            </label>
          </div>
        ) : (
          planBoard && (
            <div className={c.bar}>
              <select id="label-filter" className={c.select} value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)} aria-label={L("فیلتر بر اساس برچسب", "Filter by label")}>
                <option value="">{L("همهٔ برچسب‌ها", "All labels")}</option>
                {planBoard.board.labels.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
              <label className={c.muted} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input id="mine-plan" type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> {L("فقط کارت‌های من", "Only my cards")}
              </label>
            </div>
          )
        )}
        {/* Month, week or day, one tap away on every screen (Hamed, Nov 24 2026) */}
        {(view === "month" || view === "week" || view === "day") && (
          <div role="tablist" aria-label={L("نمای تقویم", "Calendar view")} style={{ display: "inline-flex", gap: 2, padding: 3, borderRadius: 10, background: "#ebe7df", margin: "0 0 8px" }}>
            {VIEWS.map(([k, label]) => (
              <button key={k} role="tab" aria-selected={view === k} onClick={() => setView(k)} style={{ border: "none", cursor: "pointer", padding: "6px 14px", borderRadius: 8, fontWeight: 700, fontSize: 13, background: view === k ? "#fff" : "transparent", color: view === k ? "#1d2125" : "#5e6c84", boxShadow: view === k ? "0 1px 2px rgba(0,0,0,.12)" : "none", fontFamily: "inherit" }}>
                {L(label)}
              </button>
            ))}
          </div>
        )}
        {view !== "board" && <ZoneBanner />}
        {error && <div className={c.error}>{error}</div>}
        {!ready ? (
          <p className={c.muted}>{L("در حال بارگذاری…", "Loading…")}</p>
        ) : view === "month" ? (
          <MonthView cards={cards} onOpen={openPost} onOpenCard={(card) => setOpen({ bid: card.board_id, id: card.id })} onMove={move} onNew={newPost} />
        ) : view === "week" || view === "day" ? (
          <WeekView key={view} span={view === "day" ? 1 : 7} cards={cards} onOpen={openPost} onOpenCard={(card) => setOpen({ bid: card.board_id, id: card.id })} onMove={move} onNew={newPost} />
        ) : view === "board" ? (
          <div className={c.boardWrap}>
          <BoardView
            board={planBoard.board}
            users={planBoard.users}
            admin={admin}
            filter={planFilter}
            onOpen={(id) => setOpen({ bid: planBoard.board.id, id })}
            onMove={(id, fields) => move({ id, board_id: planBoard.board.id }, fields)}
            onAdd={(listId, title, extra) => add(planBoard.board.id, listId, title, extra)}
            onListOp={listOp}
          />
          </div>
        ) : (
          <>
            <h2 style={{ margin: 0, fontSize: 18 }}>{L(LIST_TABS.find(([k]) => "list-" + k === view)?.[1] || ["", ""])}</h2>
            <PostList cards={cards} tab={view.slice(5)} admin={admin} onOpen={openPost} onAction={quick} />
          </>
        )}
      </div>

      {open && data[open.bid] && (
        <CardEditor key={open.id} boardId={open.bid} cardId={open.id} board={data[open.bid].board} users={data[open.bid].users} me={data[open.bid].me} onClose={() => setOpen(null)} onChanged={load} onOpenCard={(id) => setOpen({ bid: open.bid, id })} onCompose={(bid, id) => {
          setOpen(null);
          setCompose({ bid, id });
        }} />
      )}
      {compose && first && (
        <Composer
          key={compose.id || "new" + compose.start}
          boards={boards}
          boardId={compose.bid}
          cardId={compose.id}
          start={compose.start}
          me={first.me}
          channels={first.channels}
          settings={first.settings}
          sources={sources}
          onClose={() => {
            setCompose(null);
            load();
          }}
          onSaved={load}
          onOpenCard={(bid, id) => {
            setCompose(null);
            setOpen({ bid, id });
          }}
        />
      )}
      {panel === "source" && planBoard && <SourcePicker sources={sources} admin={admin} onPick={fromSource} onClose={() => setPanel("")} />}
      {panel === "channels" && first && <ChannelsPanel channels={first.channels} settings={first.settings} onClose={() => setPanel("")} />}
      {panel === "archive" && planBoard && <ArchivePanel board={planBoard.board} onRestored={load} onClose={() => setPanel("")} />}
      {panel === "settings" && planBoard && (
        <BoardSettings board={planBoard.board} onSave={async (body) => {
          await calApi(`/boards/${planBoard.board.id}`, { method: "PATCH", body });
          await load();
        }} onClose={() => setPanel("")} />
      )}
    </div>
  );
}

export default function Page() {
  return (
    <Shell wide>
      {(user) => (
        <Suspense>
          <Calendar user={user} />
        </Suspense>
      )}
    </Shell>
  );
}
