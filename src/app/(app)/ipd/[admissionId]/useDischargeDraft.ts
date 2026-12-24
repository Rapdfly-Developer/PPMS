"use client";

// The discharge summary while it is being written, in the ward and in OT. It saves itself, unsigned,
// so closing it (or leaving the file) by mistake loses nothing: it opens again as it was left.

import { useEffect, useRef, useState } from "react";
import { useAutoSave } from "@/lib/useAutoSave";
import type { DischargeData } from "@/lib/ipd";
import { useUnsaved } from "./LeaveGuard";

export function useDischargeDraft({ opened, fresh, hasSaved, resumed, onKeep, save }: {
  /** The summary as it opens. */
  opened: DischargeData;
  /** The summary as the file alone gives it, for starting fresh. */
  fresh: () => DischargeData;
  /** The file already holds an unsigned summary. */
  hasSaved: boolean;
  /** It opens with edits kept when it was closed earlier; they are sent again in case that save failed. */
  resumed: boolean;
  /** Gets the edits when the summary closes, for the next time it opens; null when there is nothing to keep. */
  onKeep: (v: DischargeData | null) => void;
  /** Saves the summary; an empty object takes the unsigned one out of the file. */
  save: (v: DischargeData | Record<string, never>) => Promise<{ error?: string }>;
}) {
  const [text, setValue] = useState(opened);
  const [touched, setTouched] = useState(resumed);
  const [saveError, setSaveError] = useState("");
  const [stored, setStored] = useState(hasSaved);
  // Changes when the summary starts fresh, so its fields are drawn again
  const [round, setRound] = useState(0);
  const sent = useRef<DischargeData | null>(resumed ? null : opened);
  const inFlight = useRef<Promise<unknown> | null>(null);
  // While signing or clearing nothing is saved, so a late save can't replace the signed summary or bring cleared edits back
  const phase = useRef<"open" | "busy" | "done">("open");

  const send = async (v: DischargeData): Promise<string | undefined> => {
    if (phase.current === "done") return undefined;
    if (phase.current === "busy") return "Please wait a moment.";
    const sending = save(v).catch(() => ({ error: "Could not save. Check the connection and try again." }));
    inFlight.current = sending;
    const r = await sending;
    if (!r.error) sent.current = v;
    setSaveError(r.error ?? "");
    return r.error;
  };
  const saveState = useAutoSave(text, async (v) => { const err = await send(v); if (err) throw new Error(err); }, 30000, { paused: !touched });

  // Closed before the last edits were sent: send them now, and keep them for the next time it opens
  const last = useRef({ text, touched, onKeep, send });
  useEffect(() => { last.current = { text, touched, onKeep, send }; });
  useEffect(() => () => {
    const l = last.current;
    if (phase.current === "done") { l.onKeep(null); return; }
    if (!l.touched) return;
    l.onKeep(l.text);
    if (sent.current !== l.text) void l.send(l.text);
  }, []);

  // Leaving asks only when the edits could not be saved
  useUnsaved({
    label: "Discharge Summary",
    hint: "could not be saved yet",
    dirty: () => touched && !!saveError && sent.current !== text,
    pending: () => touched && sent.current !== text,
    save: () => send(text),
    discard: async () => { phase.current = "done"; return undefined; },
  });

  return {
    text, saveState: touched ? saveState : ("idle" as const), saveError, round,
    /** There are edits, or an unsigned summary in the file, to clear. */
    canClear: touched || stored,
    setText: (v: DischargeData) => { setValue(v); setTouched(true); },
    /** Drops every edit, also the saved ones, and starts again from the file. Returns an error, if any. */
    clear: async (): Promise<string | undefined> => {
      phase.current = "busy";
      await inFlight.current;
      const r = await save({}).catch(() => ({ error: "Could not clear. Check the connection and try again." }));
      phase.current = "open";
      if (r.error) return r.error;
      const v = fresh();
      sent.current = v;
      setValue(v); setTouched(false); setStored(false); setSaveError(""); setRound((n) => n + 1);
      onKeep(null);
      return undefined;
    },
    /** Runs the signing once any save on its way has finished. Returns its error, if any. */
    signWith: async (sign: () => Promise<{ error?: string }>): Promise<string | undefined> => {
      phase.current = "busy";
      await inFlight.current;
      let error: string | undefined;
      try { error = (await sign()).error; } catch { error = "Could not sign the summary. Check the connection and try again."; }
      phase.current = error ? "open" : "done";
      return error;
    },
  };
}
