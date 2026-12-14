"use client";

import { useEffect, useState } from "react";
import { DEFAULT_DEMO_USER, readDemoUser, type DemoUser } from "@/components/demo-user";

export function useDemoUser(): DemoUser | null {
  const [user, setUser] = useState<DemoUser | null>(null);
  useEffect(() => {
    setUser(readDemoUser() ?? DEFAULT_DEMO_USER);
  }, []);
  return user;
}
