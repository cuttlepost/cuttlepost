import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { useState } from "react";
import { friendlyError } from "../src/lib/errors";
import { ConfirmDialog, PromptDialog } from "../src/ui";

afterEach(cleanup);

function Opener({ onConfirm }: { onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && <ConfirmDialog title="Delete it?" body="Gone for good." onConfirm={onConfirm} onCancel={() => setOpen(false)} />}
    </>
  );
}

test("a confirmation starts on Cancel, keeps Tab inside, closes on Escape and gives focus back", async () => {
  const onConfirm = vi.fn();
  render(<Opener onConfirm={onConfirm} />);
  await userEvent.click(screen.getByRole("button", { name: "Open" }));
  expect(screen.getByRole("alertdialog", { name: "Delete it?" })).toBeTruthy();
  expect(document.activeElement?.textContent).toBe("Cancel");
  await userEvent.tab();
  expect(document.activeElement?.textContent).toBe("Delete");
  await userEvent.tab();
  expect(document.activeElement?.textContent).toBe("Cancel");
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(document.activeElement?.textContent).toBe("Open");
  expect(onConfirm).not.toHaveBeenCalled();
});

test("a prompt focuses its field and submits on Enter", async () => {
  const onConfirm = vi.fn();
  render(<PromptDialog title="Name" body="Pick one" defaultValue="a" onConfirm={onConfirm} onCancel={() => {}} />);
  expect(document.activeElement?.tagName).toBe("INPUT");
  await userEvent.keyboard("b{Enter}");
  expect(onConfirm).toHaveBeenCalledWith("ab");
});

test("errors say what to do, and unknown ones are passed through", () => {
  expect(friendlyError(new Error("Total alias quota exceeded"), "x")).toContain("Delete one");
  expect(friendlyError(new TypeError("Failed to fetch"), "x")).toContain("Check your connection");
  expect(friendlyError(new Error("500"), "Try later")).toBe("Try later");
  expect(friendlyError(new Error("No MX record found"), "x")).toBe("No MX record found");
});
