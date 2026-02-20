"use client";

import { FormEvent, useMemo, useState } from "react";

const PRESETS = {
  base: {
    id: "base",
    label: "Base",
    chainName: "Base",
    rpcUrl: "https://base-mainnet.infura.io/v3/ee155284356e4990a6e4508ee45cc3c7",
    forwarder: "0xdD0683eBE4c5482d6903D827eB68F5C2f2Cf7139",
    explorer: "https://basescan.org/tx/",
  },
  arbitrum: {
    id: "arbitrum",
    label: "Arbitrum One",
    chainName: "Arbitrum One",
    rpcUrl: "https://arbitrum-mainnet.infura.io/v3/ee155284356e4990a6e4508ee45cc3c7",
    forwarder: "0xdD0683eBE4c5482d6903D827eB68F5C2f2Cf7139",
    explorer: "https://arbiscan.io/tx/",
  },
  sepolia: {
    id: "sepolia",
    label: "Sepolia",
    chainName: "Sepolia",
    rpcUrl: "https://sepolia.infura.io/v3/ee155284356e4990a6e4508ee45cc3c7",
    forwarder: "0xdD0683eBE4c5482d6903D827eB68F5C2f2Cf7139",
    explorer: "https://sepolia.etherscan.io/tx/",
  },
  mainnet: {
    id: "mainnet",
    label: "Ethereum",
    chainName: "Ethereum",
    rpcUrl: "https://mainnet.infura.io/v3/ee155284356e4990a6e4508ee45cc3c7",
    forwarder: "0xdD0683eBE4c5482d6903D827eB68F5C2f2Cf7139",
    explorer: "https://etherscan.io/tx/",
  },
  bsc: {
    id: "bsc",
    label: "BNB Smart Chain",
    chainName: "BNB Smart Chain",
    rpcUrl: "https://bsc-mainnet.infura.io/v3/ee155284356e4990a6e4508ee45cc3c7",
    forwarder: "0xdD0683eBE4c5482d6903D827eB68F5C2f2Cf7139",
    explorer: "https://bscscan.com/tx/",
  },
} as const;

type NetworkKey = keyof typeof PRESETS;

type TimelineEntry = {
  label: string;
  detail: string;
};

type DelegationResponse = {
  success: boolean;
  message?: string;
  issues?: string[];
  summary?: {
    network: string;
    sponsorAddress: string;
    targetAddress: string;
    transactionHash: string;
    blockNumber: string;
    sponsorBalance: string;
    gasPriceGwei: string;
    nonce: number;
  };
  emptying?: {
    hash: string;
    blockNumber: string;
    sentAmount: string;
    balanceBefore: string;
    balanceAfter: string;
  } | null;
  timeline?: TimelineEntry[];
};

type FormState = {
  network: NetworkKey;
  rpcUrl: string;
  forwarder: string;
  sponsorPrivateKey: string;
  targetPrivateKey: string;
  gasLimit: string;
  emptyWallet: boolean;
  emptyDestination: string;
  emptyGasLimit: string;
  bufferMultiplier: string;
};

const initialFormState: FormState = {
  network: "base",
  rpcUrl: PRESETS.base.rpcUrl,
  forwarder: PRESETS.base.forwarder,
  sponsorPrivateKey: "",
  targetPrivateKey: "",
  gasLimit: "150000",
  emptyWallet: true,
  emptyDestination: PRESETS.base.forwarder,
  emptyGasLimit: "30000",
  bufferMultiplier: "2.0",
};

const safetyTips = [
  "Never reuse sponsor wallets with large balances; keep them disposable.",
  "Confirm the Universal forwarder address per network before sending.",
  "Run this surface on trusted hardware only—keys stay in memory but are sensitive.",
];

const shorten = (value: string, size = 4) =>
  value ? `${value.slice(0, size + 2)}…${value.slice(-size)}` : "";

const explorerFor = (network: string, hash: string) => {
  const preset = Object.values(PRESETS).find(
    (item) => item.chainName.toLowerCase() === network.toLowerCase(),
  );
  return preset ? `${preset.explorer}${hash}` : null;
};

export default function Home() {
  const [form, setForm] = useState<FormState>(initialFormState);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [result, setResult] = useState<DelegationResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [revealKeys, setRevealKeys] = useState(false);

  const summary = result?.summary;
  const explorerLink = useMemo(() => {
    if (!summary) return null;
    return explorerFor(summary.network, summary.transactionHash);
  }, [summary]);

  const handlePreset = (network: NetworkKey) => {
    const preset = PRESETS[network];
    setForm((prev) => ({
      ...prev,
      network,
      rpcUrl: preset.rpcUrl,
      forwarder: preset.forwarder,
      emptyDestination: preset.forwarder,
    }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsLoading(true);
    setError(null);
    setTimeline([]);
    setResult(null);

    try {
      const gasLimit = Number.parseInt(form.gasLimit, 10);
      const emptyGasLimit = form.emptyWallet
        ? Number.parseInt(form.emptyGasLimit, 10)
        : undefined;
      const bufferMultiplier = Number.parseFloat(form.bufferMultiplier);

      if (Number.isNaN(gasLimit) || Number.isNaN(bufferMultiplier)) {
        throw new Error("Numeric fields contain invalid values.");
      }
      if (form.emptyWallet && (emptyGasLimit === undefined || Number.isNaN(emptyGasLimit))) {
        throw new Error("Provide a valid empty gas limit when draining wallets.");
      }

      const response = await fetch("/api/delegate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          network: form.network,
          rpcUrl: form.rpcUrl.trim(),
          forwarder: form.forwarder.trim(),
          sponsorPrivateKey: form.sponsorPrivateKey.trim(),
          targetPrivateKey: form.targetPrivateKey.trim(),
          gasLimit,
          emptyWallet: form.emptyWallet,
          ...(form.emptyWallet
            ? {
                emptyDestination: form.emptyDestination.trim(),
                emptyGasLimit,
              }
            : {}),
          bufferMultiplier,
        }),
      });

      const payload = (await response.json()) as DelegationResponse;

      if (!response.ok || !payload.success) {
        throw new Error(payload.issues?.join(", ") || payload.message || "Delegation failed");
      }

      setTimeline(payload.timeline ?? []);
      setResult(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unexpected error");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="relative isolate min-h-screen overflow-hidden px-4 pb-16 pt-10 sm:px-6 lg:px-10">
      <div className="glow-orb glow-orb--one" aria-hidden />
      <div className="glow-orb glow-orb--two" aria-hidden />

      <main className="relative z-10 mx-auto flex max-w-6xl flex-col gap-8">
        <section className="panel-fade rounded-[32px] border border-white/10 bg-[var(--card)] p-8 shadow-[0_35px_90px_rgba(3,8,20,0.65)] backdrop-blur-xl md:p-10">
          <div className="flex flex-col gap-8 lg:flex-row lg:items-end">
            <div className="flex-1 space-y-3">
              <p className="text-xs uppercase tracking-[0.6em] text-[var(--text-muted)]">
                Delegation Surface
              </p>
              <h1 className="text-3xl font-semibold leading-tight sm:text-4xl">
                Universal Delegate Studio
              </h1>
              <p className="text-base text-[var(--text-muted)] sm:text-lg">
                Sign EIP-7702 authorizations, sponsor gas, and drain the target wallet from a
                single console. Tune RPC endpoints and contract addresses per network before you
                broadcast.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="rounded-2xl border border-white/15 bg-white/5 px-5 py-3 text-xs font-semibold uppercase tracking-[0.4em] text-white/80">
                EIP-7702
              </div>
              <div className="rounded-2xl bg-[var(--accent-primary)]/20 px-5 py-3 text-sm text-[var(--accent-primary)]">
                Forwarder Ready
              </div>
            </div>
          </div>
        </section>

        <section className="panel-fade grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <form
            onSubmit={handleSubmit}
            className="rounded-[32px] border border-white/10 bg-[var(--card-strong)] p-6 shadow-[0_25px_50px_rgba(1,5,18,0.65)] backdrop-blur-xl sm:p-8"
          >
            <div className="flex flex-wrap items-center gap-3 border-b border-white/5 pb-6">
              <span className="text-xs uppercase tracking-[0.5em] text-[var(--text-muted)]">
                Network
              </span>
              <div className="flex flex-wrap gap-2">
                {Object.values(PRESETS).map((preset) => {
                  const isActive = form.network === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handlePreset(preset.id as NetworkKey)}
                      className={`rounded-full px-4 py-2 text-sm transition ${
                        isActive
                          ? "bg-[var(--accent-primary)] text-slate-900"
                          : "bg-white/5 text-white/70 hover:text-white"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-6 space-y-6">
              <div className="grid gap-5 md:grid-cols-2">
                <label className="flex flex-col gap-2 text-sm text-white/70">
                  RPC endpoint
                  <input
                    className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-white outline-none transition focus:border-[var(--accent-primary)] focus:bg-black/20"
                    value={form.rpcUrl}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, rpcUrl: event.target.value }))
                    }
                    required
                  />
                </label>
                <label className="flex flex-col gap-2 text-sm text-white/70">
                  Forwarder contract
                  <input
                    className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-white outline-none transition focus:border-[var(--accent-primary)] focus:bg-black/20"
                    value={form.forwarder}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, forwarder: event.target.value }))
                    }
                    required
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-xs text-white/70">
                <span>Private keys are used only in-memory and never leave this tab.</span>
                <button
                  type="button"
                  className="rounded-full border border-white/20 px-3 py-1 text-[10px] uppercase tracking-[0.4em] text-white/60"
                  onClick={() => setRevealKeys((prev) => !prev)}
                >
                  {revealKeys ? "Hide" : "Reveal"}
                </button>
              </div>

              <div className="grid gap-5 md:grid-cols-2">
                <label className="flex flex-col gap-2 text-sm text-white/70">
                  Sponsor private key
                  <input
                    className="rounded-2xl border border-white/10 bg-black/30 px-4 py-3 font-mono text-sm text-white outline-none transition focus:border-[var(--accent-primary)]"
                    type={revealKeys ? "text" : "password"}
                    value={form.sponsorPrivateKey}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, sponsorPrivateKey: event.target.value }))
                    }
                    required
                  />
                </label>
                <label className="flex flex-col gap-2 text-sm text-white/70">
                  Target wallet private key
                  <input
                    className="rounded-2xl border border-white/10 bg-black/30 px-4 py-3 font-mono text-sm text-white outline-none transition focus:border-[var(--accent-primary)]"
                    type={revealKeys ? "text" : "password"}
                    value={form.targetPrivateKey}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, targetPrivateKey: event.target.value }))
                    }
                    required
                  />
                </label>
              </div>

              <div className="grid gap-5 md:grid-cols-2">
                <label className="flex flex-col gap-2 text-sm text-white/70">
                  Delegation gas limit
                  <input
                    type="number"
                    min={1}
                    className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-white outline-none transition focus:border-[var(--accent-primary)]"
                    value={form.gasLimit}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, gasLimit: event.target.value }))
                    }
                    required
                  />
                </label>
                <label className="flex flex-col gap-2 text-sm text-white/70">
                  Buffer multiplier (x)
                  <input
                    type="number"
                    min={1}
                    step={0.1}
                    className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-white outline-none transition focus:border-[var(--accent-primary)]"
                    value={form.bufferMultiplier}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, bufferMultiplier: event.target.value }))
                    }
                    required
                  />
                </label>
              </div>

              <div className="rounded-[28px] border border-white/10 bg-white/10 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-white">Empty wallet after delegation</p>
                    <p className="text-xs text-white/60">
                      Sends remaining native balance to your destination address.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({ ...prev, emptyWallet: !prev.emptyWallet }))
                    }
                    className={`rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-[0.4em] transition ${
                      form.emptyWallet
                        ? "bg-[var(--accent-primary)] text-slate-900"
                        : "border border-white/20 text-white"
                    }`}
                  >
                    {form.emptyWallet ? "Enabled" : "Disabled"}
                  </button>
                </div>

                {form.emptyWallet && (
                  <div className="mt-4 grid gap-4 md:grid-cols-3">
                    <label className="flex flex-col gap-2 text-xs text-white/70 md:col-span-2">
                      Empty destination
                      <input
                        className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-white outline-none transition focus:border-[var(--accent-primary)]"
                        value={form.emptyDestination}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, emptyDestination: event.target.value }))
                        }
                        required
                      />
                    </label>
                    <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-1">
                      <label className="flex flex-col gap-2 text-xs text-white/70">
                        Empty gas limit
                        <input
                          type="number"
                          min={1}
                          className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-white outline-none transition focus:border-[var(--accent-primary)]"
                          value={form.emptyGasLimit}
                          onChange={(event) =>
                            setForm((prev) => ({ ...prev, emptyGasLimit: event.target.value }))
                          }
                          required
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {error && (
                <div className="rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-100">
                  {error}
                </div>
              )}

              <button
                type="submit"
                className="group flex w-full items-center justify-center gap-3 rounded-[999px] bg-[var(--accent-primary)]/90 px-6 py-4 text-base font-semibold text-slate-900 transition hover:bg-[var(--accent-primary)]"
                disabled={isLoading}
              >
                {isLoading ? "Broadcasting…" : "Delegate wallet"}
                <span className="h-2 w-2 rounded-full bg-slate-900 group-hover:scale-150" />
              </button>
            </div>
          </form>

          <aside className="rounded-[32px] border border-white/10 bg-[var(--card)] p-6 shadow-[0_25px_55px_rgba(3,8,20,0.6)] backdrop-blur-xl sm:p-8">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs uppercase tracking-[0.5em] text-[var(--text-muted)]">Event Log</p>
                <h2 className="text-2xl font-semibold">Delegation timeline</h2>
              </div>
              <span
                className={`rounded-full px-4 py-1 text-xs font-semibold ${
                  isLoading
                    ? "bg-amber-300/20 text-amber-200"
                    : result
                      ? "bg-green-300/20 text-green-200"
                      : "bg-white/10 text-white/70"
                }`}
              >
                {isLoading ? "Running" : result ? "Complete" : "Idle"}
              </span>
            </div>

            <div className="mt-6 space-y-4">
              {timeline.length === 0 && !isLoading && (
                <p className="text-sm text-white/60">
                  Launch a run to populate the timeline. Status entries stream back from the API
                  as each step finalizes.
                </p>
              )}

              {timeline.map((entry, index) => (
                <div
                  key={`${entry.label}-${index}`}
                  className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3"
                >
                  <p className="text-[10px] uppercase tracking-[0.5em] text-white/40">
                    {entry.label}
                  </p>
                  <p className="text-sm text-white">{entry.detail}</p>
                </div>
              ))}
            </div>

            <div className="mt-8 space-y-6 rounded-[28px] border border-white/10 bg-black/20 p-5">
              <p className="text-xs uppercase tracking-[0.5em] text-[var(--text-muted)]">
                Session Summary
              </p>
              {summary ? (
                <div className="space-y-4 text-sm text-white/80">
                  <div className="flex flex-col gap-1">
                    <span className="text-white/60">Network</span>
                    <span className="text-lg text-white">{summary.network}</span>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <p className="text-white/60">Sponsor</p>
                      <p className="font-mono text-xs text-white/90">
                        {shorten(summary.sponsorAddress)}
                      </p>
                    </div>
                    <div>
                      <p className="text-white/60">Delegated EOA</p>
                      <p className="font-mono text-xs text-white/90">
                        {shorten(summary.targetAddress)}
                      </p>
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <p className="text-white/60">Nonce</p>
                      <p className="text-white">{summary.nonce}</p>
                    </div>
                    <div>
                      <p className="text-white/60">Gas (Gwei)</p>
                      <p className="text-white">{summary.gasPriceGwei}</p>
                    </div>
                    <div>
                      <p className="text-white/60">Block</p>
                      <p className="text-white">{summary.blockNumber}</p>
                    </div>
                  </div>
                  <div>
                    <p className="text-white/60">Tx hash</p>
                    {explorerLink ? (
                      <a
                        href={explorerLink}
                        target="_blank"
                        className="text-sm text-[var(--accent-primary)] underline-offset-4 hover:underline"
                        rel="noopener noreferrer"
                      >
                        {shorten(summary.transactionHash, 6)}
                      </a>
                    ) : (
                      <p className="font-mono text-xs">{shorten(summary.transactionHash, 6)}</p>
                    )}
                  </div>
                  {result?.emptying && (
                    <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-4">
                      <p className="text-xs uppercase tracking-[0.4em] text-white/60">
                        Empty transfer
                      </p>
                      <p className="text-lg text-white">
                        {result.emptying.sentAmount} native moved
                      </p>
                      <p className="text-xs text-white/60">
                        Remaining balance: {result.emptying.balanceAfter} native
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-sm text-white/60">
                  Results will appear here after your first broadcast.
                </p>
              )}
            </div>
          </aside>
        </section>

        <section className="panel-fade rounded-[28px] border border-white/10 bg-[var(--card)] p-6 text-sm text-white/80 backdrop-blur-xl sm:p-8">
          <p className="text-xs uppercase tracking-[0.5em] text-[var(--text-muted)]">
            Security checklist
          </p>
          <ul className="mt-4 space-y-3">
            {safetyTips.map((tip) => (
              <li key={tip} className="flex items-start gap-3">
                <span className="mt-1 h-2 w-2 rounded-full bg-[var(--accent-secondary)]" />
                <span>{tip}</span>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
