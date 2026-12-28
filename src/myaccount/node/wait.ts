// create --wait: checks the new node until it is running.
import { formatMyAccountCommand } from '../api.js';
import { AppError, CliError, EXIT_CODES } from '../../core/errors.js';
import { pollUntilFound, type PollOptions } from '../../core/waiter.js';
import type { NodeClient } from './client.js';
import type { NodeCreateResult, NodeDetails } from './types.js';

// create --wait checks every 10 seconds for up to 20 minutes.
const NODE_READY_POLL: PollOptions = { attempts: 120, intervalMs: 10_000 };
const NODE_READY_STATUS = 'Running';

// Polls until the new node is running. Every failure names the node,
// because it exists and is billed even when the wait gives up.
export async function waitForNodeReady(
  client: NodeClient,
  result: NodeCreateResult,
  dependencies: {
    nodeReadyPoll?: PollOptions;
    progress?: (line: string) => void;
  }
): Promise<NodeDetails> {
  const nodeId = result.node_create_response?.[0]?.id;
  if (nodeId === undefined) {
    throw new CliError(
      'E2E did not return the new node, so the CLI cannot wait for it.',
      {
        code: 'NODE_WAIT_FAILED',
        // The create went through, so running it again makes a second node.
        exitCode: EXIT_CODES.general,
        suggestion: `Run ${formatMyAccountCommand('node list')} to find the node and check its status.`
      }
    );
  }

  const poll = dependencies.nodeReadyPoll ?? NODE_READY_POLL;
  const check = createReadyCheck(client, nodeId, dependencies.progress);
  const ready = await pollUntilFound(check, poll).catch((error: unknown) => {
    throw toNodeWaitError(error, nodeId);
  });

  if (ready === undefined) {
    const minutes = Math.round((poll.attempts * poll.intervalMs) / 60_000);
    throw new CliError(
      `Node ${nodeId} is not running after ${minutes} minutes.`,
      {
        code: 'NODE_WAIT_TIMEOUT',
        details: [`Node ID: ${nodeId}`],
        exitCode: EXIT_CODES.general,
        suggestion: `The node exists and is billed. Check it with ${formatMyAccountCommand(`node get ${nodeId}`)}, or delete it with ${formatMyAccountCommand(`node delete ${nodeId}`)}.`
      }
    );
  }

  return ready;
}

// One status check per call. A status change is reported once, and a check
// that fails for a reason worth retrying (a timeout, a server error) is
// tried again on the next round, up to MAX_FAILED_CHECKS in a row.
function createReadyCheck(
  client: NodeClient,
  nodeId: number,
  progress: ((line: string) => void) | undefined
): () => Promise<NodeDetails | undefined> {
  let lastStatus: string | undefined;
  let failedChecks = 0;

  return async () => {
    try {
      const node = await checkNodeReady(client, nodeId);
      failedChecks = 0;
      if (node.status !== lastStatus) {
        lastStatus = node.status;
        progress?.(`Node ${nodeId}: ${node.status}\n`);
      }

      return node.status === NODE_READY_STATUS ? node : undefined;
    } catch (error: unknown) {
      failedChecks += 1;
      if (
        error instanceof AppError &&
        error.exitCode === EXIT_CODES.network &&
        failedChecks < MAX_FAILED_CHECKS
      ) {
        progress?.(
          `Node ${nodeId}: check failed (${error.message}), trying again\n`
        );
        return undefined;
      }

      throw error;
    }
  };
}

const MAX_FAILED_CHECKS = 3;

async function checkNodeReady(
  client: NodeClient,
  nodeId: number
): Promise<NodeDetails> {
  const node = await client.getNode(String(nodeId));

  if (/fail|error/i.test(node.status)) {
    throw new CliError(
      `Node ${nodeId} failed to start (status: ${node.status}).`,
      {
        code: 'NODE_CREATE_FAILED',
        details: [`Node ID: ${nodeId}`],
        exitCode: EXIT_CODES.general,
        suggestion: `Delete it with ${formatMyAccountCommand(`node delete ${nodeId}`)} and create it again, or contact support if it keeps failing.`
      }
    );
  }

  return node;
}

function toNodeWaitError(error: unknown, nodeId: number): CliError {
  if (error instanceof CliError && error.code === 'NODE_CREATE_FAILED') {
    return error;
  }

  return new CliError(
    `Node ${nodeId} was created, but checking whether it is running failed.`,
    {
      cause: error,
      code: 'NODE_WAIT_FAILED',
      details: [
        `Node ID: ${nodeId}`,
        ...(error instanceof Error ? [`Reason: ${error.message}`] : [])
      ],
      // Keep 3 for a revoked token. Anything else exits 1, never the "safe
      // to retry" 5: the node was created, so running create again makes a
      // second one.
      exitCode:
        error instanceof AppError && error.exitCode === EXIT_CODES.auth
          ? EXIT_CODES.auth
          : EXIT_CODES.general,
      suggestion: `The node exists and is billed. Check it with ${formatMyAccountCommand(`node get ${nodeId}`)}.`
    }
  );
}
