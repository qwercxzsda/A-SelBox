import { Button, Group, Select, Stack, Text } from "@mantine/core";
import type { Company } from "./api/types.ts";

/** Mantine's Select reads "" as nothing selected, so the empty choice has a value of its own. */
const NO_COMPANY = "none";

/**
 * The company choice in the fee and assignment editors; "Add company" sits beside the label,
 * never inside it.
 */
export function CompanyField({
  companies,
  value,
  emptyLabel,
  initialFocus,
  error,
  onChange,
  onAddCompany,
}: {
  companies: Company[];
  /** A company ID, or "" when none is chosen. */
  value: string;
  emptyLabel: string;
  /** Marks the select for the editor's opening focus. */
  initialFocus: boolean;
  error: string | undefined;
  onChange: (companyId: string | null) => void;
  onAddCompany: () => void;
}) {
  return (
    <Stack gap={4}>
      <Group justify="space-between" align="flex-start" gap="xs">
        <Text className="ui-input-label">Company</Text>
        <Button type="button" variant="subtle" size="compact-sm" onClick={onAddCompany}>
          Add company
        </Button>
      </Group>
      <Select
        aria-label="Company"
        data-autofocus={initialFocus || undefined}
        searchable
        openOnFocus={false}
        nothingFoundMessage="Nothing found"
        allowDeselect={false}
        value={value || NO_COMPANY}
        data={[
          { value: NO_COMPANY, label: emptyLabel },
          ...companies.map((company) => ({ value: company.id, label: company.name })),
        ]}
        onChange={(id) => {
          onChange(id === NO_COMPANY ? null : id);
        }}
        error={error}
      />
    </Stack>
  );
}
