import type { Dispatch, SetStateAction } from "react";
import { useForm } from "@mantine/form";
import type { SkuConfigurationChange } from "./api/sku-configuration-types.ts";
import type { FeeEditorState } from "./workspace-view-state.ts";
import { removePeriodPaths } from "./sku-configuration-form.ts";

export function useSkuEditorForm(
  editing: FeeEditorState,
  onEditingChange: Dispatch<SetStateAction<FeeEditorState>>,
) {
  const form = useForm<SkuConfigurationChange>({
    mode: "controlled",
    initialValues: editing.form,
    // The workspace stores a checkpoint on every edit. It initializes this form
    // when reopened; copying checkpoints back into the live form would reset edits.
    onValuesChange: (values, previous) => {
      onEditingChange((current) => ({
        ...current,
        form: values,
        submitError: values.sku === previous.sku ? current.submitError : null,
      }));
    },
  });

  /** Starts over from a draft with no visited fields. */
  function loadDraft(draft: SkuConfigurationChange) {
    onEditingChange((current) => ({ ...current, visited: [] }));
    form.setValues(draft);
  }

  function visit(path: string) {
    onEditingChange((current) =>
      current.visited.includes(path)
        ? current
        : { ...current, visited: [...current.visited, path] },
    );
  }

  function removePeriod(index: number) {
    onEditingChange((current) => ({
      ...current,
      visited: removePeriodPaths(current.visited, index),
    }));
    form.removeListItem("periods", index);
  }

  return {
    form,
    loadDraft,
    visit,
    removePeriod,
  };
}
