import { useEffect, useRef, useState } from "react";
import { Alert, Button, Group } from "@mantine/core";

export function useDiscardConfirmation() {
  const [request, setRequest] = useState<{
    question: string;
    action: "Discard" | "Replace";
    confirm: () => void;
    opener: Element | null;
  } | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (request) keep.current?.focus();
  }, [request]);
  function ask(question: string, action: "Discard" | "Replace", confirm: () => void) {
    const opener = document.activeElement;
    setRequest((current) => current ?? { question, action, confirm, opener });
  }
  const confirmation = request ? (
    <Alert color="orange" title={request.question}>
      <Group gap="xs">
        <Button
          ref={keep}
          variant="default"
          onClick={() => {
            setRequest(null);
            if (request.opener instanceof HTMLElement) request.opener.focus();
          }}
        >
          Keep editing
        </Button>
        <Button
          color="red"
          onClick={() => {
            setRequest(null);
            request.confirm();
          }}
        >
          {request.action}
        </Button>
      </Group>
    </Alert>
  ) : null;
  return { ask, confirmation };
}
