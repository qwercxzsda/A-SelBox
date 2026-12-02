import { useEffect, useEffectEvent } from "react";

/**
 * Back can bring a whole page back as it was left. `onChanged` runs when another page of this tab
 * has saved something else since, such as the session of an account whose link was opened there.
 */
export function useReturnedPage(savedState: () => string, onChanged: () => void) {
  const changed = useEffectEvent(onChanged);
  useEffect(() => {
    let left = "";
    const onHide = () => {
      left = savedState();
    };
    const onShow = ({ persisted }: PageTransitionEvent) => {
      if (persisted && savedState() !== left) changed();
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
    };
  }, [savedState]);
}
