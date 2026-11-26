import type { RefObject } from "react";
import { CloseButton, TextInput, type CloseButtonProps, type TextInputProps } from "@mantine/core";

import "./SearchInput.css";

interface SearchInputProps extends Omit<
  TextInputProps,
  | "value"
  | "defaultValue"
  | "onChange"
  | "rightSection"
  | "rightSectionPointerEvents"
  | "label"
  | "description"
> {
  inputRef: RefObject<HTMLInputElement | null>;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  clearLabel?: string;
  clearButtonSize?: CloseButtonProps["size"];
}

/** One visible label and contextual placeholder; clearing keeps the typing position. */
export function SearchInput({
  inputRef,
  value,
  onChange,
  clearLabel = "Clear search",
  clearButtonSize,
  ...props
}: SearchInputProps) {
  return (
    <TextInput
      {...props}
      ref={inputRef}
      label="Search"
      value={value}
      onChange={(event) => {
        onChange(event.currentTarget.value);
      }}
      rightSectionPointerEvents="auto"
      rightSection={
        value ? (
          <CloseButton
            className="search-clear"
            aria-label={clearLabel}
            size={clearButtonSize}
            disabled={Boolean(props.disabled) || Boolean(props.readOnly)}
            onClick={() => {
              onChange("");
              inputRef.current?.focus();
            }}
          />
        ) : undefined
      }
    />
  );
}
