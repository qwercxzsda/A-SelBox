import type { HTMLAttributes } from "react";

type InspectableRowProps = Pick<
  HTMLAttributes<HTMLTableRowElement>,
  "className" | "tabIndex" | "aria-selected" | "aria-haspopup" | "onClick" | "onKeyDown"
>;

/** A row from the previous result, shown while the next one loads, must not open. */
function isPlaceholderRow(row: HTMLTableRowElement) {
  return row.closest("[data-placeholder]") !== null;
}

/** Shared pointer, keyboard, and focus behavior for selectable table rows. */
export function inspectableRowProps(
  selected: boolean,
  onSelect: () => void,
  opensDialog = true,
): InspectableRowProps {
  return {
    className: "inspectable-row",
    tabIndex: 0,
    "aria-selected": selected,
    "aria-haspopup": opensDialog ? "dialog" : undefined,
    onClick: (event) => {
      if (
        event.target instanceof Element &&
        event.target.closest("button, a, input, select, textarea")
      )
        return;
      if (window.getSelection()?.type === "Range") return;
      if (isPlaceholderRow(event.currentTarget)) return;
      event.currentTarget.focus();
      onSelect();
    },
    onKeyDown: (event) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (!isPlaceholderRow(event.currentTarget)) onSelect();
      }
    },
  };
}
