import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Recover } from "../src/pages/Recover";
import { ToastProvider } from "../src/ui";

afterEach(cleanup);

test("recovery has labelled fields, a way back and help for people without a username", () => {
  render(<ToastProvider><Recover /></ToastProvider>);
  expect(screen.getByLabelText("Username")).toBeTruthy();
  expect(screen.getByLabelText("Recovery code")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Back to sign in" }).getAttribute("href")).toBe("/");
  expect(screen.getByText(/Ask whoever runs this server for a\s+recovery link/)).toBeTruthy();
});
