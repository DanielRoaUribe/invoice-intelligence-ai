"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";
import type { ApiClient } from "./api/http";
import { describeError } from "./api/http";
import { useAuth } from "./auth/auth-context";

export type ResourceState<T> =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; value: T };

interface Settled<T> {
  key: string;
  state: { status: "error"; message: string } | { status: "ready"; value: T };
}

/**
 * Loads data through the authenticated client. `key` must change whenever the
 * inputs of `load` change; a newer key shows "loading" until its own result
 * arrives, so a slow older response can never overwrite a newer one.
 */
export function useResource<T>(
  load: (client: ApiClient) => Promise<T>,
  key: string,
): {
  state: ResourceState<T>;
  reload: () => void;
  /** Replaces the loaded value, e.g. with the fresh detail a mutation returned. */
  replace: (value: T) => void;
} {
  const { client } = useAuth();
  const [version, setVersion] = useState(0);
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  const fullKey = `${key}#${version}`;
  const execute = useEffectEvent(() => load(client));

  useEffect(() => {
    let active = true;
    execute().then(
      (value) => {
        if (active) setSettled({ key: fullKey, state: { status: "ready", value } });
      },
      (error: unknown) => {
        if (active) {
          setSettled({
            key: fullKey,
            state: { status: "error", message: describeError(error) },
          });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [fullKey]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);
  const replace = useCallback(
    (value: T) =>
      setSettled({ key: fullKey, state: { status: "ready", value } }),
    [fullKey],
  );

  const state: ResourceState<T> =
    settled && settled.key === fullKey ? settled.state : { status: "loading" };
  return { state, reload, replace };
}
