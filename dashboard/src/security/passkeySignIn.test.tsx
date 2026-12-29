import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";
import { signInWithPasskey, usePasskeyAutofill } from "./passkeySignIn";

const { startAuthentication, cancelCeremony, supported } = vi.hoisted(() => ({
  startAuthentication: vi.fn(), cancelCeremony: vi.fn(), supported: vi.fn(),
}));
vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication, browserSupportsWebAuthnAutofill: supported, WebAuthnAbortService: { cancelCeremony },
}));
vi.mock("../api", () => ({ api: { passkeyLoginChallenge: vi.fn(), passkeyLoginVerify: vi.fn() } }));
const mockedApi = vi.mocked(api);

function Page({ armed = true, onChosen = () => {} }: { armed?: boolean; onChosen?: (response: unknown) => void }) {
  usePasskeyAutofill(armed, onChosen);
  return null;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("PublicKeyCredential", class {});
  supported.mockResolvedValue(true);
  mockedApi.passkeyLoginChallenge.mockResolvedValue({ challenge: "one" } as never);
  startAuthentication.mockReturnValue(new Promise(() => {}));
});
afterEach(() => vi.useRealTimers());

it("offers saved passkeys as soon as the page opens and passes on the choice", async () => {
  startAuthentication.mockResolvedValue({ id: "key" });
  const onChosen = vi.fn();
  render(<Page onChosen={onChosen} />);
  await waitFor(() => expect(onChosen).toHaveBeenCalledWith({ id: "key" }));
  expect(startAuthentication).toHaveBeenCalledWith({ optionsJSON: { challenge: "one" }, useBrowserAutofill: true });
});

it("asks for nothing when the browser cannot offer passkeys", async () => {
  supported.mockResolvedValue(false);
  render(<Page />);
  await waitFor(() => expect(supported).toHaveBeenCalled());
  await act(async () => {});
  expect(mockedApi.passkeyLoginChallenge).not.toHaveBeenCalled();
});

it("withdraws the offer once another sign-in starts", async () => {
  const { rerender } = render(<Page />);
  await waitFor(() => expect(startAuthentication).toHaveBeenCalledOnce());
  rerender(<Page armed={false} />);
  expect(cancelCeremony).toHaveBeenCalledOnce();
});

it("replaces the challenge before the server's five minutes run out", async () => {
  vi.useFakeTimers();
  render(<Page />);
  await act(() => vi.advanceTimersByTimeAsync(3 * 60_000));
  expect(startAuthentication).toHaveBeenCalledOnce();
  await act(() => vi.advanceTimersByTimeAsync(75_000));
  expect(startAuthentication).toHaveBeenCalledTimes(2);
});

it("lets the button's challenge be the last one the server sets", async () => {
  let answerAutofill!: (value: never) => void;
  mockedApi.passkeyLoginChallenge
    .mockReturnValueOnce(new Promise(resolve => { answerAutofill = resolve; }))
    .mockResolvedValueOnce({ challenge: "two" } as never);
  startAuthentication.mockResolvedValue({ id: "key" });
  const { rerender } = render(<Page />);
  await waitFor(() => expect(mockedApi.passkeyLoginChallenge).toHaveBeenCalledOnce());
  rerender(<Page armed={false} />);
  const pressed = signInWithPasskey(false);
  await act(async () => {});
  expect(mockedApi.passkeyLoginChallenge).toHaveBeenCalledOnce();
  answerAutofill({ challenge: "one" } as never);
  await pressed;
  expect(startAuthentication).toHaveBeenCalledOnce();
  expect(startAuthentication).toHaveBeenCalledWith({ optionsJSON: { challenge: "two" } });
});
