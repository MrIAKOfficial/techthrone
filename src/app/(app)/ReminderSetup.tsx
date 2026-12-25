"use client";

import { useEffect, useState } from "react";
import {
  subscribePushAction,
  testPushAction,
  unsubscribePushAction,
} from "@/app/actions";

type State =
  | "loading"
  | "unsupported"
  | "ios-install"
  | "denied"
  | "off"
  | "on"
  | "no-server";

function urlBase64ToUint8Array(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/**
 * Daily reminders (9 AM, 2 PM, 8 PM) as phone/desktop notifications. Each
 * device opts in separately; iPhones must add the app to the Home Screen first.
 */
export function ReminderSetup({
  publicKey,
  times,
}: {
  publicKey: string;
  times: string;
}) {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      let next: State;
      if (!publicKey) next = "no-server";
      else if (!("serviceWorker" in navigator) || !("Notification" in window)) {
        const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
        next = ios ? "ios-install" : "unsupported";
      } else if (!("PushManager" in window)) {
        next = /iphone|ipad|ipod/i.test(navigator.userAgent)
          ? "ios-install"
          : "unsupported";
      } else if (Notification.permission === "denied") next = "denied";
      else {
        const reg = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });
        const sub = await reg.pushManager.getSubscription();
        next = sub ? "on" : "off";
      }
      if (alive) setState(next);
    })().catch(() => alive && setState("unsupported"));
    return () => {
      alive = false;
    };
  }, [publicKey]);

  async function turnOn() {
    setBusy(true);
    setNote("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));
      const res = await subscribePushAction(JSON.parse(JSON.stringify(sub)));
      if (!res.ok) {
        setNote(res.error);
        return;
      }
      setState("on");
      setNote("Reminders are on for this device.");
    } catch {
      setNote("Could not turn on notifications in this browser.");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setNote("");
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await unsubscribePushAction(sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    setNote("");
    const res = await testPushAction();
    setNote(
      res.ok ? "Test sent. It should appear in a few seconds." : res.error,
    );
    setBusy(false);
  }

  if (state === "loading" || state === "unsupported" || state === "no-server")
    return null;

  if (state === "on") {
    return (
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-2.5 text-sm text-emerald-900">
        <span className="font-semibold">🔔 Daily reminders on</span>
        <span className="text-emerald-800">{times}</span>
        <span className="ml-auto flex gap-3">
          <button
            className="font-semibold text-emerald-800 underline-offset-2 hover:underline disabled:opacity-50"
            disabled={busy}
            onClick={test}
          >
            Send test
          </button>
          <button
            className="font-semibold text-slate-600 underline-offset-2 hover:underline disabled:opacity-50"
            disabled={busy}
            onClick={turnOff}
          >
            Turn off
          </button>
        </span>
        {note && (
          <span className="w-full text-xs text-emerald-800">{note}</span>
        )}
      </div>
    );
  }

  return (
    <div className="card mb-4 flex flex-col gap-3 border-brand-100 bg-gradient-to-br from-brand-50 to-white p-4 sm:flex-row sm:items-center">
      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-lg text-white"
        aria-hidden="true"
      >
        🔔
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-slate-900">
          Get daily reminders on this device
        </div>
        {state === "ios-install" ? (
          <p className="text-sm text-slate-600">
            On iPhone: tap <strong>Share</strong> →{" "}
            <strong>Add to Home Screen</strong>, open the app from the Home
            Screen, then turn reminders on here.
          </p>
        ) : state === "denied" ? (
          <p className="text-sm text-slate-600">
            Notifications are blocked for this site. Allow them in the
            browser&apos;s site settings, then reload.
          </p>
        ) : (
          <p className="text-sm text-slate-600">
            A notification at {times} with what needs doing: bills to send,
            payments and expenses to enter.
          </p>
        )}
        {note && <p className="mt-1 text-xs text-red-700">{note}</p>}
      </div>
      {state === "off" && (
        <button
          className="btn btn-primary shrink-0"
          disabled={busy}
          onClick={turnOn}
        >
          {busy ? "Turning on…" : "Turn on reminders"}
        </button>
      )}
    </div>
  );
}
