"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from "react";

import {
  createPublicPresenceClient,
  normalizeTutorPresenceId,
  normalizePresenceStatus,
} from "@/lib/publicPresenceClient";

const PublicPresenceContext = createContext(null);

const enabled =
  process.env.NEXT_PUBLIC_PUBLIC_PRESENCE_ENABLED ===
  "true";

export function PublicPresenceProvider({ children }) {
  const registrations = useRef(new Map());
  const clientRef = useRef(null);

  const [state, setState] = useState({
    phase: "initial",
    statuses: {},
  });

  const synchronize = useCallback(() => {
    clientRef.current?.setTutorIds(
      [...registrations.current.keys()]
    );
  }, []);

  const register = useCallback(value => {
    const id = normalizeTutorPresenceId(value);

    if (!enabled || !id) {
      return () => {};
    }

    const count =
      registrations.current.get(id) ?? 0;

    registrations.current.set(id, count + 1);

    synchronize();

    let released = false;

    return () => {
      if (released) {
        return;
      }

      released = true;

      const remaining =
        (registrations.current.get(id) ?? 1) - 1;

      if (remaining <= 0) {
        registrations.current.delete(id);
      } else {
        registrations.current.set(id, remaining);
      }

      synchronize();
    };
  }, [synchronize]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let active = true;
    let client = null;

    function updateState(next) {
      if (active) {
        setState(next);
      }
    }

    try {
      client = createPublicPresenceClient({
        onChange: updateState,
      });

      clientRef.current = client;

      synchronize();
    } catch {
      updateState({
        phase: "unavailable",
        statuses: {},
      });
    }

    return () => {
      active = false;

      if (clientRef.current === client) {
        clientRef.current = null;
      }

      client?.stop();
    };
  }, [synchronize]);

  const value = useMemo(() => ({
    enabled,
    phase: state.phase,
    statuses: state.statuses,
    register,
  }), [state, register]);

  return (
    <PublicPresenceContext.Provider value={value}>
      {children}
    </PublicPresenceContext.Provider>
  );
}

export function useTutorPresence(
  tutorUserId,
  initialStatus
) {
  const context = useContext(PublicPresenceContext);

  const id = normalizeTutorPresenceId(tutorUserId);

  const register = context?.register;

  useEffect(() => {
    if (!id || !register) {
      return;
    }

    return register(id);
  }, [id, register]);

  if (!id) {
    return null;
  }

  if (!context?.enabled) {
    return normalizePresenceStatus(initialStatus);
  }

  const liveStatus = normalizePresenceStatus(
    context.statuses[id]
  );

  if (liveStatus) {
    return liveStatus;
  }

  // API snapshot is the initial display only.
  // Do not restore stale online or classroom states
  // after a real-time subscription becomes unavailable.
  if (context.phase === "initial") {
    return normalizePresenceStatus(initialStatus);
  }

  return null;
}
