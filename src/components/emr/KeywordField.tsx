"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { chipMatcher, CHIP_MATCH_CLASS, dropTypedTerm, type ChipMatch } from "@/lib/chip-match";
import { bumpUse, byUse, useFold, useLoadCounts, useSuggest } from "@/components/ui/Suggest";
import { useIpdNote } from "@/app/(app)/emr/[udid]/EmrActionsContext";

/**
 * Distinguishes single from double activation (click/touch/keyboard).
 * Returns a stable `activate()` to call on each interaction event.
 * Single fires after `delay` ms with no second call; double fires immediately
 * on the second call. The 250ms delay prevents a double-tap from appending
 * the keyword before removing it.
 */
function useDoubleActivation(onSingle: () => void, onDouble: () => void, delay = 250) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const singleRef = useRef(onSingle);
  const doubleRef = useRef(onDouble);
  singleRef.current = onSingle;
  doubleRef.current = onDouble;

  useEffect(() => () => { if (timerRef.current !== null) clearTimeout(timerRef.current); }, []);

  return useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      doubleRef.current();
    } else {
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        singleRef.current();
      }, delay);
    }
  }, [delay]);
}

function loadKws(fieldKey: string): string[] {
  try { return JSON.parse(localStorage.getItem(`kw_${fieldKey}`) ?? "[]"); } catch { return []; }
}

function saveKws(fieldKey: string, kws: string[]) {
  try { localStorage.setItem(`kw_${fieldKey}`, JSON.stringify(kws)); } catch { /* storage unavailable */ }
}

/** Default (built-in) keywords the user deleted for this field. */
function loadHidden(fieldKey: string): string[] {
  try { return JSON.parse(localStorage.getItem(`kw_hidden_${fieldKey}`) ?? "[]"); } catch { return []; }
}

function saveHidden(fieldKey: string, kws: string[]) {
  try { localStorage.setItem(`kw_hidden_${fieldKey}`, JSON.stringify(kws)); } catch { /* storage unavailable */ }
}

export function keywordEntries(text: string): string[] {
  const normalized = text.replace(/\r/g, "");
  const parts = normalized.includes("•") ? normalized.split("•") : normalized.split("\n");
  return parts.map((part) => part.trim()).filter(Boolean);
}

export function appendKeywordAsBullet(text: string, keyword: string): string {
  // A partly typed term the keyword matches is replaced by it, not kept as its own point
  const items = keywordEntries(dropTypedTerm(text, keyword));
  if (!items.some((item) => item.toLowerCase() === keyword.toLowerCase())) {
    items.push(keyword);
  }
  return items.map((item) => `• ${item}`).join("\n");
}

/**
 * The keyword to save from a field with "+ Keyword": the last point typed,
 * without any keywords already known that sit in front of it. With
 * "Blurred Vision Irritation" and "Blurred Vision" known, only "Irritation"
 * is new. Text that is only a known keyword is returned whole.
 */
export function newKeywordFromText(text: string, known: readonly string[]): string {
  const last = (keywordEntries(text).at(-1) ?? "").trim();
  if (!last) return "";
  const sorted = [...known].map((k) => k.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  let rest = last;
  for (;;) {
    const lc = rest.toLowerCase();
    const hit = sorted.find((k) => {
      const kl = k.toLowerCase();
      return lc.startsWith(kl) && (lc.length === kl.length || /[\s,;/]/.test(lc[kl.length]));
    });
    if (!hit) break;
    const after = rest.slice(hit.length).replace(/^[\s,;/]+/, "");
    if (!after) return last;
    // "Pain in eye" is one keyword that only starts with "Pain": keep it whole
    if (JOINING_WORDS.has(after.split(/\s+/)[0].toLowerCase())) break;
    rest = after;
  }
  return rest;
}

/** Words that continue a phrase, so what follows belongs to the keyword before it. */
const JOINING_WORDS = new Set([
  "in", "on", "of", "at", "with", "without", "while", "when", "during", "after", "before",
  "for", "to", "from", "and", "or", "since", "due", "around", "behind", "near", "over",
  "under", "by", "than", "like", "as", "into", "upon", "within", "along", "across",
]);

function keywordRows(value: string, minimum: number): number {
  return Math.max(minimum, Math.min(8, value.replace(/\r/g, "").split("\n").length));
}

/**
 * Folds keywords saved under older storage keys into this field's key, once.
 *
 * Chief complaint was captured in two places that each kept their own list —
 * the booking form under `ppms:complaint-keywords`, the EMR under
 * `kw_ge_chiefComplaint` — so a term saved on one side never appeared on the
 * other. Both now read one key; this carries the existing vocabulary across
 * rather than silently dropping what doctors had already built up.
 */
function migrateLegacyKws(fieldKey: string, legacyKeys: readonly string[]) {
  try {
    const current = loadKws(fieldKey);
    const merged = [...current];
    let moved = false;
    for (const legacy of legacyKeys) {
      const raw = localStorage.getItem(legacy);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const k of parsed) {
          if (typeof k === "string" && k && !merged.includes(k)) { merged.push(k); moved = true; }
        }
      }
      localStorage.removeItem(legacy);
    }
    if (moved) saveKws(fieldKey, merged);
  } catch { /* storage unavailable — nothing to migrate */ }
}

/** Single chip button with double-activation support. */
function ChipBtn({
  kw,
  onSingle,
  onDouble,
  className,
  children,
}: {
  kw: string;
  onSingle: () => void;
  onDouble: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const activate = useDoubleActivation(onSingle, onDouble);
  return (
    <button
      type="button"
      onClick={activate}
      title={`${kw} — double-tap to remove from text`}
      className={className}
    >
      {children}
    </button>
  );
}

/** How long a chip stays red asking "Delete?" before going back to normal. */
const DELETE_CONFIRM_MS = 3000;

/**
 * A keyword chip with an × button. Clicking × turns the whole chip red with
 * "Delete?" for a few seconds; clicking the red chip deletes the keyword,
 * otherwise it goes back to normal on its own.
 */
function DeletableChip({
  kw,
  onSingle,
  onDouble,
  onDelete,
  custom,
  match = null,
}: {
  kw: string;
  onSingle: () => void;
  onDouble: () => void;
  onDelete: () => void;
  custom: boolean;
  /** Highlight while the field's typed text matches this keyword. */
  match?: ChipMatch;
}) {
  const [armed, setArmed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timerRef.current !== null) clearTimeout(timerRef.current); }, []);

  const arm = () => {
    setArmed(true);
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { timerRef.current = null; setArmed(false); }, DELETE_CONFIRM_MS);
  };

  if (armed) {
    return (
      <button
        type="button"
        onClick={() => {
          if (timerRef.current !== null) clearTimeout(timerRef.current);
          timerRef.current = null;
          setArmed(false);
          onDelete();
        }}
        title={`Click to delete the keyword "${kw}"`}
        aria-label={`Confirm delete keyword "${kw}"`}
        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-red-500 bg-red-500 text-caption font-semibold text-white hover:bg-red-600 transition-colors"
      >
        <Trash2 size={10} strokeWidth={2.5} /> Delete?
      </button>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-0.5 pl-2 pr-0.5 py-0.5 rounded-full border text-caption transition-colors ${
        match
          ? CHIP_MATCH_CLASS[match]
          : custom
          ? "border-[var(--color-primary-300)] bg-[var(--color-primary-50)] text-[var(--color-primary-700)]"
          : "border-[var(--color-border)] bg-white text-[var(--color-ink-600)] hover:border-[var(--color-primary-400)] hover:text-[var(--color-primary-700)]"
      }`}
    >
      <ChipBtn kw={kw} onSingle={onSingle} onDouble={onDouble} className={custom ? "hover:underline" : ""}>
        {kw}
      </ChipBtn>
      <button
        type="button"
        onClick={arm}
        className="grid place-items-center w-4 h-4 rounded-full text-[var(--color-ink-300)] hover:bg-red-50 hover:text-red-500 transition-colors"
        title={`Delete keyword "${kw}"`}
        aria-label={`Delete keyword "${kw}"`}
      >
        <X size={9} strokeWidth={2.5} />
      </button>
    </span>
  );
}

function KeywordChips({
  fieldKey,
  onAppend,
  onRemoveFromText,
  disabled,
  builtIns = [],
  legacyKeys,
  typed = "",
}: {
  fieldKey: string;
  onAppend: (kw: string) => void;
  onRemoveFromText: (kw: string) => void;
  disabled: boolean;
  /** The field's current text; chips matching what is being typed are highlighted. */
  typed?: string;
  /** Default suggestions. Deleting one hides it for this field in this browser. */
  builtIns?: readonly string[];
  legacyKeys?: readonly string[];
}) {
  const [kws, setKws] = useState<string[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    if (legacyKeys?.length) migrateLegacyKws(fieldKey, legacyKeys);
    setKws(loadKws(fieldKey));
    setHidden(loadHidden(fieldKey));
  }, [fieldKey, legacyKeys]);

  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

  const remove = (kw: string) => {
    const next = kws.filter((k) => !same(k, kw));
    setKws(next);
    saveKws(fieldKey, next);
    if (builtIns.some((b) => same(b, kw)) && !hidden.some((h) => same(h, kw))) {
      const nextHidden = [...hidden, kw];
      setHidden(nextHidden);
      saveHidden(fieldKey, nextHidden);
    }
  };

  const shownBuiltIns = builtIns.filter((b) => !hidden.some((h) => same(h, b)));
  // A built-in the user also saved would otherwise render twice.
  const custom = kws.filter((k) => !builtIns.some((b) => same(b, k)));
  const matchOf = chipMatcher(typed, [...shownBuiltIns, ...custom]);
  const counts = useLoadCounts(fieldKey);
  const ordered = byUse([...shownBuiltIns, ...custom], counts);
  // The IPD doctor's notes show every keyword (no "+ n more")
  const inIpdNote = !!useIpdNote();
  const { shown, toggle } = useFold(ordered, inIpdNote ? 999 : 8);

  if (disabled || ordered.length === 0) return null;

  return (
    <>
      {shown.map((kw) => {
        const isCustom = custom.includes(kw);
        return (
          <DeletableChip
            key={isCustom ? kw : `builtin-${kw}`}
            kw={kw}
            custom={isCustom}
            match={matchOf(kw)}
            onSingle={() => { bumpUse(fieldKey, kw); onAppend(kw); }}
            onDouble={() => onRemoveFromText(kw)}
            onDelete={() => remove(kw)}
          />
        );
      })}
      {toggle}
    </>
  );
}

function AddKeywordButton({
  getValue,
  fieldKey,
  onRefresh,
  builtIns = [],
}: {
  getValue: () => string;
  fieldKey: string;
  onRefresh: () => void;
  builtIns?: readonly string[];
}) {
  const add = () => {
    // Adding a default keyword that was deleted brings it back
    const hidden = loadHidden(fieldKey);
    const shownBuiltIns = builtIns.filter((b) => !hidden.some((h) => h.toLowerCase() === b.toLowerCase()));
    // Only the newly typed words are saved, not the keywords already in front of them
    const raw = newKeywordFromText(getValue(), [...shownBuiltIns, ...loadKws(fieldKey)]);
    if (!raw) return;
    const unhidden = hidden.filter((h) => h.toLowerCase() !== raw.toLowerCase());
    if (unhidden.length !== hidden.length) saveHidden(fieldKey, unhidden);
    const kws = loadKws(fieldKey);
    if (!kws.includes(raw)) saveKws(fieldKey, [...kws, raw]);
    onRefresh();
  };

  return (
    <button
      type="button"
      onClick={add}
      className="self-start inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[var(--color-primary-300)] bg-[var(--color-primary-50)] text-caption font-medium text-[var(--color-primary-700)] hover:bg-[var(--color-primary-100)] transition-colors whitespace-nowrap"
    >
      <Plus size={11} strokeWidth={2.5} />
      Keyword
    </button>
  );
}

/** Remove one complete keyword entry without affecting longer phrases that contain it. */
export function removeKeywordFromText(text: string, kw: string): string {
  if (text.includes("•") || text.includes("\n")) {
    return keywordEntries(text)
      .filter((entry) => entry.toLowerCase() !== kw.toLowerCase())
      .map((entry) => `• ${entry}`)
      .join("\n");
  }

  const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // Comma-separated: "a, Kw, b" → "a, b"  |  "a, Kw" → "a"  |  "Kw, b" → "b"
  // Word-boundary anchors ensure "Pain" doesn't strip "Eye Pain".
  const commaRe = new RegExp(
    `(?:^|(?<=,)\\s*)${escaped}(?=\\s*(?:,|$))`,
    "i"
  );

  // Attempt comma-aware removal first (text contains a comma)
  if (text.includes(",")) {
    const parts = text.split(",").map((p) => p.trim());
    const idx = parts.findIndex((p) => p.toLowerCase() === kw.toLowerCase());
    if (idx !== -1) {
      parts.splice(idx, 1);
      return parts.filter(Boolean).join(", ").trim();
    }
    // keyword not a standalone comma-token — fall through to word removal
    void commaRe; // suppress unused-var lint
  }

  // Space/newline-separated (textarea): use word boundaries
  const spaceRe = new RegExp(`(?<![\\w])${escaped}(?![\\w])`, "i");
  return text
    .replace(spaceRe, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^\s+|\s+$/g, "");
}

/* ── Autocomplete ─────────────────────────────────────────────────────────── */

/** The point being typed, as typed (after the last bullet, comma or line break). */
function typedTail(text: string): string {
  return (text.split(/[•\n,]/).pop() ?? "").trim();
}

/**
 * Type-ahead suggestions for a keyword field: the field's keywords (defaults
 * not deleted + saved ones), most used first. Picking one adds it as a point;
 * "Save as keyword" saves the typed text and adds it.
 */
function useKeywordSuggest({ fieldKey, value, onChange, builtIns = [], onSaved, apply = appendKeywordAsBullet }: {
  fieldKey: string; value: string; onChange: (v: string) => void; builtIns?: readonly string[]; onSaved: () => void;
  /** How a picked keyword goes into the text (default: as a bullet point). */
  apply?: (value: string, kw: string) => string;
}) {
  const [version, setVersion] = useState(0);
  const options = useMemo(() => {
    void version;
    const hidden = loadHidden(fieldKey).map((h) => h.toLowerCase());
    return [...builtIns.filter((b) => !hidden.includes(b.toLowerCase())), ...loadKws(fieldKey)];
  }, [fieldKey, builtIns, version]);
  return useSuggest({
    ns: fieldKey,
    term: typedTail(value),
    options,
    onPick: (kw) => onChange(apply(value, kw)),
    onAddNew: (text) => {
      const kws = loadKws(fieldKey);
      if (!kws.some((k) => k.toLowerCase() === text.toLowerCase())) saveKws(fieldKey, [...kws, text]);
      const hidden = loadHidden(fieldKey);
      const unhidden = hidden.filter((h) => h.toLowerCase() !== text.toLowerCase());
      if (unhidden.length !== hidden.length) saveHidden(fieldKey, unhidden);
      setVersion((x) => x + 1);
      onChange(apply(value, text));
      onSaved();
    },
  });
}

/**
 * Adds the type-ahead list to a keyword field whose input is drawn by the
 * caller (e.g. with its chips in a separate KeywordChipsRow).
 */
export function KeywordSuggest({ fieldKey, builtIns, value, onChange, apply, disabled, children }: {
  fieldKey: string; builtIns?: readonly string[]; value: string; onChange: (v: string) => void;
  apply?: (value: string, kw: string) => string; disabled?: boolean;
  children: (input: { onFocus: () => void; onBlur: () => void; onKeyDown: (e: React.KeyboardEvent) => void; autoComplete: string }) => React.ReactNode;
}) {
  const suggest = useKeywordSuggest({ fieldKey, value, onChange, builtIns, apply, onSaved: () => {} });
  return (
    <div className="relative flex-1 min-w-0">
      {children(suggest.inputProps)}
      {!disabled && suggest.menu}
    </div>
  );
}

/* ── KeywordChipsRow ──────────────────────────────────────────────────────── */

/** Renders only the Add-keyword button + keyword chips, with no input field.
 *  Use when the text input is managed externally (e.g. inside a custom row). */
export function KeywordChipsRow({
  fieldKey,
  builtIns,
  legacyKeys,
  getValue,
  onAppend,
  onRemoveFromText,
}: {
  fieldKey: string;
  getValue: () => string;
  onAppend: (kw: string) => void;
  onRemoveFromText: (kw: string) => void;
  builtIns?: readonly string[];
  legacyKeys?: readonly string[];
}) {
  const [tick, setTick] = useState(0);
  return (
    <div data-overview-hide className="flex flex-wrap items-center gap-1.5">
      <AddKeywordButton getValue={getValue} fieldKey={fieldKey} builtIns={builtIns} onRefresh={() => setTick((t) => t + 1)} />
      <KeywordChips
        key={tick}
        fieldKey={fieldKey}
        builtIns={builtIns}
        legacyKeys={legacyKeys}
        typed={getValue()}
        onAppend={onAppend}
        onRemoveFromText={onRemoveFromText}
        disabled={false}
      />
    </div>
  );
}

/* ── KeywordInput ─────────────────────────────────────────────────────────── */

export function KeywordInput({
  fieldKey,
  value,
  onChange,
  disabled,
  placeholder,
  className,
  builtIns,
  legacyKeys,
  compact = false,
  dense = false,
}: {
  fieldKey: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** Always-offered suggestions, shown before the user's own saved keywords. */
  builtIns?: readonly string[];
  /** Older localStorage keys whose keywords should be folded into this field. */
  legacyKeys?: readonly string[];
  className?: string;
  /** One line only: the suggestions still drop down, but no keyword chips row below. */
  compact?: boolean;
  /** Tighter spacing around the keyword chips. */
  dense?: boolean;
}) {
  const [tick, setTick] = useState(0);
  const suggest = useKeywordSuggest({ fieldKey, value, onChange, builtIns, onSaved: () => setTick((t) => t + 1) });

  return (
    <div className={`flex flex-col ${dense ? "gap-1" : "gap-1.5"}`}>
      <div className="relative">
      <textarea
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={suggest.inputProps.onFocus}
        onBlur={suggest.inputProps.onBlur}
        autoComplete="off"
        onKeyDown={(e) => {
          suggest.inputProps.onKeyDown(e);
          if (e.key === "Enter") e.stopPropagation();
        }}
        placeholder={placeholder}
        rows={keywordRows(value, 1)}
        className={
          `${className ?? "w-full rounded-lg border border-[var(--color-border)] bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-500)] disabled:bg-[var(--color-surface-sunken)]"} resize-none`
        }
      />
      {!disabled && suggest.menu}
      </div>
      {!disabled && !compact && (
        <div data-overview-hide className={`flex flex-wrap items-center ${dense ? "gap-1" : "gap-1.5"}`}>
          <AddKeywordButton getValue={() => value} fieldKey={fieldKey} builtIns={builtIns} onRefresh={() => setTick((t) => t + 1)} />
          <KeywordChips key={tick} fieldKey={fieldKey} builtIns={builtIns} legacyKeys={legacyKeys} typed={value} onAppend={(kw) => onChange(appendKeywordAsBullet(value, kw))} onRemoveFromText={(kw) => onChange(removeKeywordFromText(value, kw))} disabled={false} />
        </div>
      )}
    </div>
  );
}

/* ── KeywordTextarea ──────────────────────────────────────────────────────── */

export function KeywordTextarea({
  fieldKey,
  value,
  onChange,
  disabled,
  placeholder,
  rows,
  className,
  afterButtons,
  builtIns,
  legacyKeys,
  showControls = true,
}: {
  fieldKey: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** Always-offered suggestions, shown before the user's own saved keywords. */
  builtIns?: readonly string[];
  /** Older localStorage keys whose keywords should be folded into this field. */
  legacyKeys?: readonly string[];
  /** Keep the textarea here while rendering its keyword controls elsewhere. */
  showControls?: boolean;
  rows?: number;
  className?: string;
  afterButtons?: React.ReactNode;
}) {
  const [tick, setTick] = useState(0);
  const suggest = useKeywordSuggest({ fieldKey, value, onChange, builtIns, onSaved: () => setTick((t) => t + 1) });

  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative">
      <textarea
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={suggest.inputProps.onFocus}
        onBlur={suggest.inputProps.onBlur}
        autoComplete="off"
        onKeyDown={(e) => {
          suggest.inputProps.onKeyDown(e);
          if (e.key === "Enter") e.stopPropagation();
        }}
        placeholder={placeholder}
        rows={keywordRows(value, rows ?? 2)}
        className={
          `${className ?? "w-full rounded-xl border border-[var(--color-border)] bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-500)] disabled:bg-[var(--color-surface-sunken)]"} resize-none`
        }
      />
      {!disabled && suggest.menu}
      </div>
      {!disabled && showControls && (
        <KeywordTextareaControls
          fieldKey={fieldKey}
          value={value}
          onChange={onChange}
          builtIns={builtIns}
          legacyKeys={legacyKeys}
          afterButtons={afterButtons}
          tick={tick}
          onRefresh={() => setTick((current) => current + 1)}
        />
      )}
    </div>
  );
}

function KeywordTextareaControls({
  fieldKey,
  value,
  onChange,
  builtIns,
  legacyKeys,
  afterButtons,
  tick,
  onRefresh,
}: {
  fieldKey: string;
  value: string;
  onChange: (value: string) => void;
  builtIns?: readonly string[];
  legacyKeys?: readonly string[];
  afterButtons?: React.ReactNode;
  tick: number;
  onRefresh: () => void;
}) {
  return (
    <div data-overview-hide className="flex flex-wrap items-center gap-1.5">
      <AddKeywordButton getValue={() => value.trim()} fieldKey={fieldKey} builtIns={builtIns} onRefresh={onRefresh} />
      <KeywordChips key={tick} fieldKey={fieldKey} builtIns={builtIns} legacyKeys={legacyKeys} typed={value} onAppend={(kw) => onChange(appendKeywordAsBullet(value, kw))} onRemoveFromText={(kw) => onChange(removeKeywordFromText(value, kw))} disabled={false} />
      {afterButtons}
    </div>
  );
}

export function KeywordTextareaControlsRow({
  fieldKey,
  value,
  onChange,
  builtIns,
  legacyKeys,
}: {
  fieldKey: string;
  value: string;
  onChange: (value: string) => void;
  builtIns?: readonly string[];
  legacyKeys?: readonly string[];
}) {
  const [tick, setTick] = useState(0);
  return (
    <KeywordTextareaControls
      fieldKey={fieldKey}
      value={value}
      onChange={onChange}
      builtIns={builtIns}
      legacyKeys={legacyKeys}
      tick={tick}
      onRefresh={() => setTick((current) => current + 1)}
    />
  );
}
