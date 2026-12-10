"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Bell,
  BellRing,
  Mail,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

type NotificationItem = {
  id: string;
  name: string;
  service: string;
  created_at: string;
};

type NotificationResponse = {
  count: number;
  items: NotificationItem[];
};

const POLL_INTERVAL = 15000;
const LAST_SEEN_KEY = "meppeplin-admin-last-enquiry-time";
const READ_IDS_KEY = "meppeplin-admin-read-notification-ids";

function formatDate(value: string) {
  return new Date(value).toLocaleString("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function playSound() {
  try {
    const AudioContextClass = window.AudioContext;

    if (!AudioContextClass) return;

    const context = new AudioContextClass();
    const oscillator = context.createOscillator();
    const gain = context.createGain();

    oscillator.type = "sine";
    oscillator.frequency.value = 740;

    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(
      0.12,
      context.currentTime + 0.02
    );
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      context.currentTime + 0.24
    );

    oscillator.connect(gain);
    gain.connect(context.destination);

    oscillator.start();
    oscillator.stop(context.currentTime + 0.25);

    oscillator.onended = () => {
      void context.close();
    };
  } catch {
    // Audio is optional and may be blocked by browser settings.
  }
}

export default function AdminNotifications() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<NotificationResponse>({
    count: 0,
    items: [],
  });
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [readIds, setReadIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved: unknown = JSON.parse(
        window.localStorage.getItem(READ_IDS_KEY) || "[]"
      );
      return Array.isArray(saved)
        ? saved.filter((id): id is string => typeof id === "string")
        : [];
    } catch {
      return [];
    }
  });
  const [error, setError] = useState("");

  const containerRef = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  const latestSeen = useRef<number>(0);
  const soundRef = useRef(false);
  const openRef = useRef(false);

  const unreadItems = data.items.filter(
    (item) => !readIds.includes(item.id)
  );
  const unreadCount = unreadItems.length;

  function markNotificationsRead() {
    const next = [...new Set([...readIds, ...data.items.map((item) => item.id)])];
    setReadIds(next);
    window.localStorage.setItem(READ_IDS_KEY, JSON.stringify(next));
  }

  function toggleNotifications() {
    openRef.current = !open;
    if (!open) {
      markNotificationsRead();
      void refresh();
    }
    setOpen((value) => !value);
  }

  useEffect(() => {
    soundRef.current = soundEnabled;
  }, [soundEnabled]);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/notifications", {
        cache: "no-store",
      });

      if (!response.ok) {
        throw new Error("Unable to refresh notifications");
      }

      const result =
        (await response.json()) as NotificationResponse;

      setData(result);
      setError("");
      if (openRef.current) {
        setReadIds((current) => {
          const next = [...new Set([...current, ...result.items.map((item) => item.id)])];
          window.localStorage.setItem(READ_IDS_KEY, JSON.stringify(next));
          return next;
        });
      }

      const newestTimestamp = result.items.length
        ? Math.max(
            ...result.items.map((item) =>
              new Date(item.created_at).getTime()
            )
          )
        : 0;

      if (!initialized.current) {
        initialized.current = true;

        const stored = Number(
          window.localStorage.getItem(LAST_SEEN_KEY) || 0
        );

        latestSeen.current = Math.max(
          stored,
          newestTimestamp
        );

        window.localStorage.setItem(
          LAST_SEEN_KEY,
          String(latestSeen.current)
        );

        return;
      }

      if (newestTimestamp > latestSeen.current) {
        const newItems = result.items.filter(
          (item) =>
            new Date(item.created_at).getTime() >
            latestSeen.current
        );

        latestSeen.current = newestTimestamp;

        window.localStorage.setItem(
          LAST_SEEN_KEY,
          String(newestTimestamp)
        );

        if (newItems.length && soundRef.current) {
          playSound();
        }

      }
    } catch {
      setError("Notifications are temporarily unavailable.");
    }
  }, []);

  useEffect(() => {
    const initialRefresh = window.setTimeout(() => {
      void refresh();
    }, 0);

    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    }, POLL_INTERVAL);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    };

    document.addEventListener(
      "visibilitychange",
      handleVisibility
    );

    return () => {
      window.clearTimeout(initialRefresh);
      window.clearInterval(interval);
      document.removeEventListener(
        "visibilitychange",
        handleVisibility
      );
    };
  }, [refresh]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(
          event.target as Node
        )
      ) {
        openRef.current = false;
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        openRef.current = false;
        setOpen(false);
      }
    }

    document.addEventListener(
      "mousedown",
      handleOutsideClick
    );
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener(
        "mousedown",
        handleOutsideClick
      );
      document.removeEventListener(
        "keydown",
        handleEscape
      );
    };
  }, []);

  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState("");

  async function enableAlerts() {
    setError("");
    setPushStatus("");
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      setError("Background alerts are not supported here. On iOS, install the website to your Home Screen first.");
      return;
    }
    setPushBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Notification permission was not granted.");
      const response = await fetch("/api/admin/push", {cache:"no-store"});
      if (!response.ok) throw new Error("Background alerts are not configured yet.");
      const {publicKey} = await response.json() as {publicKey:string};
      const registration = await navigator.serviceWorker.register("/admin-push-sw.js");
      await navigator.serviceWorker.ready;
      const bytes = Uint8Array.from(atob(publicKey.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(publicKey.length/4)*4,"=")), c => c.charCodeAt(0));
      let subscription = await registration.pushManager.getSubscription();
      const oldKey = subscription?.options.applicationServerKey;
      if (subscription && (!oldKey || new Uint8Array(oldKey).toString() !== bytes.toString())) {
        await subscription.unsubscribe();
        subscription = null;
      }
      subscription ??= await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
      const saved = await fetch("/api/admin/push",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(subscription)});
      if (!saved.ok) throw new Error("Could not register this device.");
      setPushStatus("Background alerts enabled on this device, including after logout. Disable them before sharing this device.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not enable alerts.");
    } finally { setPushBusy(false); }
  }

  async function disableAlerts() {
    setError("");
    setPushStatus("");
    setPushBusy(true);
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        const endpoint = subscription.endpoint;
        await subscription.unsubscribe();
        const response = await fetch("/api/admin/push",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({endpoint})});
        if (!response.ok) throw new Error("Device unsubscribed locally, but server cleanup failed.");
      }
      setPushStatus("Background alerts disabled on this device.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not disable alerts.");
    } finally { setPushBusy(false); }
  }

  return (
    <div
      className="atelier-notification-root"
      ref={containerRef}
    >
      <button
        type="button"
        className="atelier-icon-button atelier-bell-button"
        aria-label={`Notifications: ${unreadCount} unread enquiries`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={toggleNotifications}
      >
        {unreadCount > 0 ? (
          <BellRing size={20} />
        ) : (
          <Bell size={20} />
        )}

        {unreadCount > 0 && (
          <span className="atelier-notification-count">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="atelier-notification-panel"
          role="dialog"
          aria-label="New enquiry notifications"
        >
          <div className="atelier-notification-header">
            <div>
              <strong>Notifications</strong>
              <span>
                {unreadCount} unread{" "}
                {unreadCount === 1 ? "notification" : "notifications"}
              </span>
            </div>

            <button
              type="button"
              className="atelier-notification-close"
              aria-label="Close notifications"
              onClick={() => { openRef.current = false; setOpen(false); }}
            >
              <X size={18} />
            </button>
          </div>

          <div className="atelier-notification-options">
            <button
              type="button"
              onClick={() => {
                setSoundEnabled((value) => !value);
                playSound();
              }}
            >
              {soundEnabled ? (
                <Volume2 size={15} />
              ) : (
                <VolumeX size={15} />
              )}
              Sound {soundEnabled ? "on" : "off"}
            </button>

            <button
              type="button"
              disabled={pushBusy}
              onClick={() => void enableAlerts()}
            >
              <Bell size={15} />
              Enable background alerts
            </button>
            <button type="button" disabled={pushBusy} onClick={() => void disableAlerts()}>Disable background alerts</button>
          </div>

          {pushStatus && <p role="status">{pushStatus}</p>}
          {error && (
            <p className="atelier-notification-error" role="alert">
              {error}
            </p>
          )}

          <div className="atelier-notification-list">
            {data.items.length === 0 ? (
              <div className="atelier-notification-empty">
                <Mail size={28} />
                <strong>No new enquiries</strong>
                <p>
                  New customer enquiries will appear here.
                </p>
              </div>
            ) : (
              data.items.map((item) => (
                <Link
                  key={item.id}
                  href="/admin/enquiries"
                  className="atelier-notification-item"
                  onClick={() => setOpen(false)}
                >
                  <div className="atelier-notification-icon">
                    <Mail size={17} />
                  </div>

                  <div>
                    <strong>{item.name}</strong>
                    <span>
                      {item.service || "Project enquiry"}
                    </span>
                    <small>
                      {formatDate(item.created_at)}
                    </small>
                  </div>
                </Link>
              ))
            )}
          </div>

          <Link
            href="/admin/enquiries"
            className="atelier-notification-footer"
            onClick={() => setOpen(false)}
          >
            View all enquiries
          </Link>
        </div>
      )}
    </div>
  );
}