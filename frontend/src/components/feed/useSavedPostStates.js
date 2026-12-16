"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState
} from "react";

import {
  SAVED_POSTS_ENABLED,
  SAVED_POSTS_CHANGED,
  validSavedPostId,
  getSavedPostStatuses,
  setSavedPost,
  notifySavedPostChanged
} from "@/lib/communitySavedPostsClient";

export default function useSavedPostStates({
  viewerId,
  postIds = [],
  enabled = true
}) {
  const active =
    SAVED_POSTS_ENABLED &&
    enabled &&
    validSavedPostId(viewerId);

  const account = active ? viewerId : null;

  const idsKey = JSON.stringify(
    [...new Set(
      postIds.filter(validSavedPostId)
    )].sort()
  );

  const [snapshot, setSnapshot] = useState({
    account: null,
    idsKey: "",
    statuses: {},
    pending: {},
    errors: {},
    loading: false,
    error: ""
  });

  const scope = useRef(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!account) return;

    const controller = new AbortController();

    const current = {
      account,
      idsKey,
      controller,
      pending: new Set(),
      versions: new Map()
    };

    scope.current = current;

    const ids = JSON.parse(idsKey);
    const allowed = new Set(ids);

    setSnapshot({
      account,
      idsKey,
      statuses: {},
      pending: {},
      errors: {},
      loading: ids.length > 0,
      error: ""
    });

    function changed(event) {
      const detail = event.detail;

      if (
        scope.current !== current ||
        detail?.viewerId !== account ||
        !allowed.has(detail.postId) ||
        typeof detail.saved !== "boolean"
      ) {
        return;
      }

      const id = detail.postId;

      current.versions.set(
        id,
        (current.versions.get(id) || 0) + 1
      );

      setSnapshot(previous => ({
        ...previous,
        statuses: {
          ...previous.statuses,
          [id]: detail.saved
        },
        errors: {
          ...previous.errors,
          [id]: ""
        }
      }));
    }

    window.addEventListener(
      SAVED_POSTS_CHANGED,
      changed
    );

    async function load() {
      try {
        for (let i = 0; i < ids.length; i += 50) {
          const batch = ids.slice(i, i + 50);

          const versions = new Map(
            batch.map(id => [
              id,
              current.versions.get(id) || 0
            ])
          );

          const result = await getSavedPostStatuses(
            batch,
            { signal: controller.signal }
          );

          if (
            controller.signal.aborted ||
            scope.current !== current
          ) return;

          setSnapshot(previous => {
            const statuses = {
              ...previous.statuses
            };

            for (const id of batch) {
              if (
                !current.pending.has(id) &&
                (current.versions.get(id) || 0) ===
                  versions.get(id)
              ) {
                if (Object.hasOwn(result, id)) {
                  statuses[id] = result[id];
                } else {
                  delete statuses[id];
                }
              }
            }

            return {
              ...previous,
              statuses
            };
          });
        }
      } catch {
        if (
          !controller.signal.aborted &&
          scope.current === current
        ) {
          setSnapshot(previous => ({
            ...previous,
            error: "Unable to load bookmark status."
          }));
        }
      } finally {
        if (
          !controller.signal.aborted &&
          scope.current === current
        ) {
          setSnapshot(previous => ({
            ...previous,
            loading: false
          }));
        }
      }
    }

    void load();

    return () => {
      controller.abort();

      window.removeEventListener(
        SAVED_POSTS_CHANGED,
        changed
      );

      if (scope.current === current) {
        scope.current = null;
      }
    };
  }, [account, idsKey, refresh]);

  const toggle = useCallback(async postId => {
    const current = scope.current;

    if (
      !account ||
      !current ||
      current.account !== account ||
      current.idsKey !== idsKey ||
      snapshot.account !== account ||
      snapshot.idsKey !== idsKey ||
      !validSavedPostId(postId) ||
      !Object.hasOwn(snapshot.statuses, postId) ||
      current.pending.has(postId)
    ) {
      return false;
    }

    const saved = !snapshot.statuses[postId];

    current.pending.add(postId);

    current.versions.set(
      postId,
      (current.versions.get(postId) || 0) + 1
    );

    setSnapshot(previous => ({
      ...previous,
      pending: {
        ...previous.pending,
        [postId]: true
      },
      errors: {
        ...previous.errors,
        [postId]: ""
      }
    }));

    try {
      const result = await setSavedPost(
        postId,
        saved,
        { signal: current.controller.signal }
      );

      if (
        current.controller.signal.aborted ||
        scope.current !== current
      ) return false;

      setSnapshot(previous => ({
        ...previous,
        statuses: {
          ...previous.statuses,
          [postId]: result.saved
        }
      }));

      notifySavedPostChanged(
        account,
        postId,
        result.saved
      );

      return true;

    } catch (error) {
      if (
        !current.controller.signal.aborted &&
        scope.current === current
      ) {
        setSnapshot(previous => {
          const statuses = {
            ...previous.statuses
          };

          // An unavailable post must not retain
          // an actionable bookmark control.
          if (
            [401, 403, 404].includes(error.status)
          ) {
            delete statuses[postId];
          }

          return {
            ...previous,
            statuses,
            errors: {
              ...previous.errors,
              [postId]:
                error.status === 429
                  ? "Please try again shortly."
                  : "Unable to update bookmark."
            }
          };
        });
      }

      return false;

    } finally {
      current.pending.delete(postId);

      if (
        !current.controller.signal.aborted &&
        scope.current === current
      ) {
        setSnapshot(previous => ({
          ...previous,
          pending: {
            ...previous.pending,
            [postId]: false
          }
        }));
      }
    }
  }, [account, idsKey, snapshot]);

  const matches =
    account !== null &&
    snapshot.account === account &&
    snapshot.idsKey === idsKey;

  const retry = useCallback(() => {
    if (scope.current?.pending.size) return;

    setRefresh(value => value + 1);
  }, []);

  return {
    enabled: active,
    statuses: matches ? snapshot.statuses : {},
    pending: matches ? snapshot.pending : {},
    errors: matches ? snapshot.errors : {},
    loading: active && (
      !matches || snapshot.loading
    ),
    error: matches ? snapshot.error : "",
    toggle,
    retry
  };
}
