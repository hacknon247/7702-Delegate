import { NextResponse } from "next/server";
import type { Chain } from "viem";
import { createWalletClient, formatEther, http, publicActions } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrum, base, bsc, mainnet, sepolia } from "viem/chains";
import { z } from "zod";

const chainKeys = ["base", "arbitrum", "sepolia", "mainnet", "bsc"] as const;
type ChainKey = (typeof chainKeys)[number];

const CHAINS: Record<ChainKey, Chain> = {
  base,
  arbitrum,
  sepolia,
  mainnet,
  bsc,
};

const addressRegex = /^0x[a-fA-F0-9]{40}$/;
const privateKeyRegex = /^0x[a-fA-F0-9]{64}$/;

const payloadSchema = z
  .object({
    network: z.enum(chainKeys),
    rpcUrl: z.string().url(),
    forwarder: z.string().regex(addressRegex, "Invalid contract address"),
    sponsorPrivateKey: z
      .string()
      .regex(privateKeyRegex, "Sponsor private key must be a 64-char hex value"),
    targetPrivateKey: z
      .string()
      .regex(privateKeyRegex, "Target private key must be a 64-char hex value"),
    gasLimit: z.number().int().positive().max(10_000_000),
    emptyWallet: z.boolean(),
    emptyDestination: z.string().regex(addressRegex).optional(),
    emptyGasLimit: z.number().int().positive().max(1_000_000).optional(),
    bufferMultiplier: z.number().min(1).max(5),
  })
  .superRefine((data, ctx) => {
    if (data.emptyWallet) {
      if (!data.emptyDestination) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["emptyDestination"],
          message: "Empty destination required when draining wallet",
        });
      }
      if (!data.emptyGasLimit) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["emptyGasLimit"],
          message: "Empty gas limit required when draining wallet",
        });
      }
    }
  });

const ZERO = BigInt(0);
const HUNDRED = BigInt(100);

type TimelineEntry = {
  label: string;
  detail: string;
};

function withTimeout<T>(promise: Promise<T>, ms: number, label: string) {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms),
    ) as Promise<T>,
  ]);
}

export async function POST(request: Request) {
  try {
    const raw = await request.json();
    const payload = payloadSchema.parse(raw);

    const chain = CHAINS[payload.network];
    const sponsorAccount = privateKeyToAccount(
      payload.sponsorPrivateKey as `0x${string}`,
    );
    const targetAccount = privateKeyToAccount(
      payload.targetPrivateKey as `0x${string}`,
    );

    const transport = http(payload.rpcUrl, {
      timeout: 30_000,
      retryCount: 3,
      retryDelay: 1_000,
    });

    const client = createWalletClient({
      account: sponsorAccount,
      chain,
      transport,
    }).extend(publicActions);

    const timeline: TimelineEntry[] = [
      {
        label: "Network",
        detail: `Preparing delegation on ${chain.name}`,
      },
    ];

    await withTimeout(client.getBlockNumber(), 10_000, "RPC health");
    timeline.push({ label: "RPC", detail: `Connected to ${payload.rpcUrl}` });

    const sponsorBalance = await client.getBalance({
      address: sponsorAccount.address,
    });
    const gasPrice = await client.getGasPrice();
    timeline.push({
      label: "Sponsor",
      detail: `Balance ${Number(sponsorBalance) / 1e18} native`,
    });

    const targetNonce = await client.getTransactionCount({
      address: targetAccount.address,
      blockTag: "pending",
    });
    timeline.push({ label: "Nonce", detail: `Target pending nonce ${targetNonce}` });

    const authorization = await client.signAuthorization({
      account: targetAccount,
      contractAddress: payload.forwarder as `0x${string}`,
      chainId: chain.id,
      nonce: targetNonce,
    });

    timeline.push({
      label: "Authorization",
      detail: `Signed payload for ${targetAccount.address}`,
    });

    const txHash = await client.sendTransaction({
      account: sponsorAccount,
      to: targetAccount.address,
      authorizationList: [authorization],
      gas: BigInt(payload.gasLimit),
    });

    timeline.push({
      label: "Delegation",
      detail: `Broadcasted transaction ${txHash}`,
    });

    const receipt = await client.waitForTransactionReceipt({
      hash: txHash,
      timeout: 120_000,
      pollingInterval: 5_000,
    });
    timeline.push({
      label: "Confirmed",
      detail: `Included in block ${receipt.blockNumber}`,
    });

    let emptying:
      | null
      | {
          hash: `0x${string}`;
          blockNumber: bigint;
          sentAmount: bigint;
          balanceBefore: bigint;
          balanceAfter: bigint;
        } = null;

    if (payload.emptyWallet) {
      if (!payload.emptyDestination || !payload.emptyGasLimit) {
        throw new Error("Empty wallet requires destination and gas limit");
      }
      const targetBalanceBefore = await client.getBalance({
        address: targetAccount.address,
      });
      if (targetBalanceBefore > ZERO) {
        const emptyClient = createWalletClient({
          account: targetAccount,
          chain,
          transport,
        }).extend(publicActions);

        const emptyGasPrice = await emptyClient.getGasPrice();
        const basisPoints = BigInt(Math.round(payload.bufferMultiplier * 100));
        const bufferedGasPrice = (emptyGasPrice * basisPoints) / HUNDRED;
        const gasCost = BigInt(payload.emptyGasLimit) * bufferedGasPrice;

        const amountToSend =
          targetBalanceBefore > gasCost ? targetBalanceBefore - gasCost : ZERO;

        if (amountToSend > ZERO) {
          const emptyHash = await emptyClient.sendTransaction({
            to: payload.emptyDestination as `0x${string}`,
            value: amountToSend,
            gas: BigInt(payload.emptyGasLimit),
          });
          const emptyReceipt = await emptyClient.waitForTransactionReceipt({
            hash: emptyHash,
            timeout: 120_000,
            pollingInterval: 5_000,
          });
          const balanceAfter = await client.getBalance({
            address: targetAccount.address,
          });
          emptying = {
            hash: emptyHash,
            blockNumber: emptyReceipt.blockNumber,
            sentAmount: amountToSend,
            balanceBefore: targetBalanceBefore,
            balanceAfter,
          };
          timeline.push({
            label: "Empty",
            detail: `Moved ${Number(amountToSend) / 1e18} native to destination`,
          });
        } else {
          timeline.push({
            label: "Empty",
            detail: "Skipped – balance fully consumed by gas",
          });
        }
      } else {
        timeline.push({ label: "Empty", detail: "Skipped – wallet already empty" });
      }
    }

    return NextResponse.json({
      success: true,
      summary: {
        network: chain.name,
        sponsorAddress: sponsorAccount.address,
        targetAddress: targetAccount.address,
        transactionHash: txHash,
        blockNumber: receipt.blockNumber.toString(),
        sponsorBalance: formatEther(sponsorBalance),
        gasPriceGwei: (Number(gasPrice) / 1e9).toFixed(4),
        nonce: targetNonce,
      },
      emptying: emptying
        ? {
            ...emptying,
            blockNumber: emptying.blockNumber.toString(),
            sentAmount: formatEther(emptying.sentAmount),
            balanceBefore: formatEther(emptying.balanceBefore),
            balanceAfter: formatEther(emptying.balanceAfter),
          }
        : null,
      timeline,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid payload",
          issues: error.issues.map((issue) => issue.message),
        },
        { status: 400 },
      );
    }

    console.error("delegate api error", error);
    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error ? error.message : "Unexpected delegation failure",
      },
      { status: 500 },
    );
  }
}
