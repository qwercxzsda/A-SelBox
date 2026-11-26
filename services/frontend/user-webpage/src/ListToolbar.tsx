import type { ReactNode, Ref, RefObject } from "react";
import { Group } from "@mantine/core";
import { PaginationBar, type PaginationBarProps } from "./PaginationBar.tsx";
import { SearchInput } from "./SearchInput.tsx";
import { RowsSelect } from "./RowsSelect.tsx";
import { pageRangeSummary } from "./pagination.ts";
import "./ListToolbar.css";

interface ListToolbarProps {
  label: string;
  controlsRef: Ref<HTMLDivElement>;
  className?: string;
  search: {
    value: string;
    placeholder: string;
    onChange: (value: string) => void;
    inputRef: RefObject<HTMLInputElement | null>;
    ariaLabel?: string;
  };
  pageSize: number;
  onPageSizeChange: (value: number) => void;
  pagination: Omit<PaginationBarProps, "summary">;
  rowCount: number;
  totalCount: number | null;
  items: string;
  message?: string;
  /** The previous result is shown while the next one loads, so its range is no longer current. */
  updating?: boolean;
  extraControls?: ReactNode;
}

export function ListToolbar({
  label,
  controlsRef,
  className,
  search,
  pageSize,
  onPageSizeChange,
  pagination,
  rowCount,
  totalCount,
  items,
  message,
  updating = false,
  extraControls,
}: ListToolbarProps) {
  return (
    <Group
      ref={controlsRef}
      tabIndex={-1}
      role="group"
      aria-label={label}
      className={["table-toolbar", className].filter(Boolean).join(" ")}
      justify="space-between"
      align="end"
    >
      <Group align="end" className="table-toolbar-fields">
        <SearchInput
          inputRef={search.inputRef}
          className="search-field"
          type="search"
          aria-label={search.ariaLabel}
          value={search.value}
          placeholder={search.placeholder}
          onChange={search.onChange}
        />
        <RowsSelect value={pageSize} onChange={onPageSizeChange} />
        {extraControls ? (
          <Group align="end" gap="xs" className="list-toolbar-extra">
            {extraControls}
          </Group>
        ) : null}
      </Group>
      <PaginationBar
        {...pagination}
        summary={
          message ??
          (updating
            ? "Updating…"
            : pageRangeSummary(pagination.pageIndex, pageSize, rowCount, totalCount, items))
        }
      />
    </Group>
  );
}
