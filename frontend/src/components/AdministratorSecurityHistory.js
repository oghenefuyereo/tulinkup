"use client";

import { useEffect, useState } from "react";

export default function AdministratorSecurityHistory() {
  const [events, setEvents] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/admin/administrator-management/security-events", {
          cache: "no-store", signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.events)) throw new Error("Administrator activity is unavailable.");
        setEvents(data.events);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  return (
    <section className="panel mt-5 space-y-3 p-5">
      <h2 className="text-lg font-bold">Recent administrator security activity</h2>
      {error ? <p role="alert">Administrator activity is unavailable.</p>
        : !events ? <p role="status">Loading administrator activity…</p>
        : !events.length ? <p>No events recorded.</p>
        : <ul className="space-y-2">
          {events.map(event => <li key={event.id}>
            {new Date(event.created_at).toLocaleString()} · {event.action.replaceAll("_", " ")} · actor {event.actor_id}
            {event.target_id ? " · account " + event.target_id : ""}
            {event.administrator_role_id ? " · role " + event.administrator_role_id : ""}
            {event.invitation_id ? " · invitation " + event.invitation_id : ""}
          </li>)}
        </ul>}
    </section>
  );
}
