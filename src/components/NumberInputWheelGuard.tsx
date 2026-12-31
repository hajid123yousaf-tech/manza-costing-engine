"use client";

import { useEffect } from "react";

/** Stops the mouse wheel from changing a focused number input. The listener is passive, so the page still scrolls. */
export function NumberInputWheelGuard() {
  useEffect(() => {
    function onWheel() {
      const el = document.activeElement;
      if (el instanceof HTMLInputElement && el.type === "number") el.blur();
    }
    document.addEventListener("wheel", onWheel, { passive: true, capture: true });
    return () => document.removeEventListener("wheel", onWheel, { capture: true });
  }, []);
  return null;
}
