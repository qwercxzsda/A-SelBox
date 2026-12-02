import { Button, Group, Select, Stack, Text } from "@mantine/core";
import type { Company } from "./api/types.ts";

/** Mantine's Select reads "" as nothing selected, so the empty choice has a value of its own. */
const NO_COMPANY = "none";

/** A company choice with an empty value; "Add company" sits beside the label, never inside it. */
export function CompanyField({
  companies,
  value,
  emptyLabel,
  initialFocus = false,
  error,
  onChange,
  onAddCompany,
}: {
  companies: Company[];
  /** A company ID, or "" when none is chosen. */
  value: string;
  emptyLabel: string;
  /** Marks the select for the editor's opening focus. */
  initialFocus?: boolean;
  error?: string;
  onChange: (companyId: string | null) => void;
  /** Absent where leaving for Companies would lose what is typed. */
  onAddCompany?: () => void;
}) {
  const select = (
    <Select
      {...(onAddCompany ? { "aria-label": "Company" } : { label: "Company" })}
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
  );
  if (!onAddCompany) return select;
  return (
    <Stack gap={4}>
      <Group justify="space-between" align="flex-start" gap="xs">
        <Text className="ui-input-label">Company</Text>
        <Button type="button" variant="subtle" size="compact-sm" onClick={onAddCompany}>
          Add company
        </Button>
      </Group>
      {select}
    </Stack>
  );
}
