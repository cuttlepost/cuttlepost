import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";

const { startAuthentication, cancelCeremony, supported } = vi.hoisted(() => ({
  startAuthentication: vi.fn(), cancelCeremony: vi.fn(), supported: vi.fn(),
}));
vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication, browserSupportsWebAuthnAutofill: supported, WebAuthnAbortService: { cancelCeremony },
}));
vi.mock("../api", () => ({ api: { passkeyLoginChallenge: vi.fn(), passkeyLoginVerify: vi.fn() } }));
const mockedApi = vi.mocked(api);
let loads = 0;
let passkeys: typeof import("./passkeySignIn");

function Page({ armed = true, onChosen = () => {} }: { armed?: boolean; onChosen?: (response: unknown) => void }) {
  passkeys.usePasskeyOffer(armed, onChosen);
  return null;
}

beforeEach(async () => {
  localStorage.clear();
  vi.resetAllMocks();
  vi.stubGlobal("PublicKeyCredential", class {});
  supported.mockResolvedValue(true);
  mockedApi.passkeyLoginChallenge.mockResolvedValue({ challenge: "one" } as never);
  startAuthentication.mockReturnValue(new Promise(() => {}));
  // Forget the last test's page load, but keep one copy of React and the API mock.
  passkeys = await import(/* @vite-ignore */ `./passkeySignIn?load=${++loads}`);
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
  const pressed = passkeys.signInWithPasskey(false);
  await act(async () => {});
  expect(mockedApi.passkeyLoginChallenge).toHaveBeenCalledOnce();
  answerAutofill({ challenge: "one" } as never);
  await pressed;
  expect(startAuthentication).toHaveBeenCalledOnce();
  expect(startAuthentication).toHaveBeenCalledWith({ optionsJSON: { challenge: "two" } });
});

it("opens the prompt by itself where a passkey has worked, then falls back to the field", async () => {
  localStorage.setItem("hme:passkey", "1");
  startAuthentication.mockRejectedValueOnce(new Error("dismissed"));
  const first = render(<Page />);
  await waitFor(() => expect(startAuthentication).toHaveBeenCalledTimes(2));
  expect(startAuthentication.mock.calls.map(([options]) => !!options.useBrowserAutofill)).toEqual([false, true]);
  first.unmount();
  render(<Page />);
  await waitFor(() => expect(startAuthentication).toHaveBeenCalledTimes(3));
  expect(startAuthentication).toHaveBeenLastCalledWith(expect.objectContaining({ useBrowserAutofill: true }));
});

it("does not open the prompt right after signing out, but keeps it for the next visit", async () => {
  passkeys.keepPasskeyHint(true);
  render(<Page />);
  await waitFor(() => expect(startAuthentication).toHaveBeenCalledOnce());
  expect(startAuthentication).toHaveBeenCalledWith(expect.objectContaining({ useBrowserAutofill: true }));
  expect(localStorage.getItem("hme:passkey")).toBe("1");
});

it("remembers only a passkey on this device, until the server rejects it", async () => {
  await passkeys.verifyPasskey({ authenticatorAttachment: "cross-platform" } as never);
  expect(localStorage.getItem("hme:passkey")).toBeNull();
  await passkeys.verifyPasskey({ authenticatorAttachment: "platform" } as never);
  expect(localStorage.getItem("hme:passkey")).toBe("1");
  mockedApi.passkeyLoginVerify.mockRejectedValue(new Error("unauthorized"));
  await expect(passkeys.verifyPasskey({} as never)).rejects.toThrow("unauthorized");
  expect(localStorage.getItem("hme:passkey")).toBeNull();
});
