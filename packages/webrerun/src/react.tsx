"use client";

import { useEffect } from "react";
import { identify, init, type User } from "./index.js";

export type WebRerunProps = {
  projectKey: string;
  host: string;
  user?: User;
  nonce?: string;
};

export function WebRerun({ projectKey, host, user, nonce }: WebRerunProps): null {
  useEffect(() => {
    // Read user once at start; later changes go through identify below.
    init({ key: projectKey, host, user, nonce });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey, host, nonce]);

  useEffect(() => {
    if (user) identify(user);
    // Compare values, not the object: apps often pass a new object each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.name, user?.email]);

  return null;
}
