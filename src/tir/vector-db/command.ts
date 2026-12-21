import { Command, Option } from 'commander';

import { addTirContextOptions } from '../../app/context-options.js';
import type { CliRuntime } from '../../app/runtime.js';
import { formatTirCommand } from '../api.js';
import { renderTirVectorDbResult } from './formatter.js';
import {
  TIR_VECTOR_DB_INTERVALS,
  TIR_VECTOR_DB_METRIC_NAMES
} from './metrics.js';
import {
  TirVectorDbService,
  VECTOR_DB_DEFAULT_WAIT_TIMEOUT,
  VECTOR_DB_SNAPSHOT_CREATE_WAIT_TIMEOUT,
  VECTOR_DB_SNAPSHOT_RESTORE_WAIT_TIMEOUT
} from './service.js';
import type {
  TirVectorDbCommandResult,
  TirVectorDbContextOptions,
  TirVectorDbCreateOptions,
  TirVectorDbDeleteOptions,
  TirVectorDbMetricGetOptions,
  TirVectorDbResizeOptions,
  TirVectorDbScaleOptions,
  TirVectorDbSnapshotDeleteOptions,
  TirVectorDbSnapshotRestoreOptions,
  TirVectorDbStateOptions
} from './types.js';

interface GlobalOptions {
  json?: boolean;
}

const WAIT_HELP = 'Wait until the database is running.';

function addWaitOptions(
  command: Command,
  defaultTimeout: string,
  help = WAIT_HELP
): Command {
  return command
    .option('--wait', help)
    .option(
      '--wait-timeout <duration>',
      'How long --wait waits, like 30s, 10m or 1h30m.',
      defaultTimeout
    );
}

export function buildTirVectorDbCommand(runtime: CliRuntime): Command {
  const pollIntervalMs = (runtime as CliRuntime & { pollIntervalMs?: number })
    .pollIntervalMs;
  const service = new TirVectorDbService({
    confirm: (message) => runtime.confirm(message),
    createTirPlanClient: (credentials) =>
      runtime.createTirPlanClient(credentials),
    createTirVectorDbClient: (credentials) =>
      runtime.createTirVectorDbClient(credentials),
    get isInteractive() {
      return runtime.isInteractive;
    },
    ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
    progress: (line) => {
      runtime.stderr.write(line);
    },
    prompt: (message) => runtime.prompt(message),
    store: runtime.store
  });
  const command = new Command('vector-db').description(
    'Manage TIR vector databases: managed Qdrant clusters for storing and searching embeddings.'
  );
  const write = (
    result: TirVectorDbCommandResult,
    commandInstance: Command
  ): void => {
    const json = commandInstance.optsWithGlobals<GlobalOptions>().json ?? false;
    if (!json && 'warnings' in result) {
      for (const warning of result.warnings ?? []) {
        runtime.stderr.write(`${warning}\n`);
      }
    }
    runtime.stdout.write(renderTirVectorDbResult(result, json));
  };

  command.helpCommand(
    'help [command]',
    'Show help for a tir vector-db command'
  );

  const plan = new Command('plan').description(
    'The CPU plans a vector database can be created on.'
  );
  addTirContextOptions(
    plan
      .command('list')
      .description(
        'List the hourly CPU plans for vector databases, with price, size and free capacity.'
      )
  ).action(
    async (options: TirVectorDbContextOptions, commandInstance: Command) => {
      write(await service.listPlans(options), commandInstance);
    }
  );
  plan.action(() => {
    plan.outputHelp();
  });
  command.addCommand(plan);

  addTirContextOptions(
    command
      .command('list')
      .description('List the vector databases in this project and location.')
  ).action(
    async (options: TirVectorDbContextOptions, commandInstance: Command) => {
      write(await service.list(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('get <vectorDbId>')
      .description('Show one vector database. It never prints the API keys.')
  ).action(
    async (
      vectorDbId: string,
      options: TirVectorDbContextOptions,
      commandInstance: Command
    ) => {
      write(await service.get(vectorDbId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('create')
        .description(
          'Create a vector database with one default collection and a 30 GB disk per node. Compute bills from success, even while it deploys.'
        )
        .addHelpText(
          'after',
          `\nExample:\n  ${formatTirCommand('vector-db create --name qdrant-search --plan-id <plan-id> --nodes 3 --wait')}\nFind <plan-id> with ${formatTirCommand('vector-db plan list')}.\n`
        )
        .requiredOption(
          '--name <name>',
          'Name: lowercase letters, digits and hyphens, starting and ending with a letter or digit, up to 50 characters.'
        )
        .requiredOption(
          '--plan-id <planId>',
          `Hourly plan id from \`${formatTirCommand('vector-db plan list')}\`.`
        )
        .option(
          '--nodes <nodes>',
          'Node count from 3 to 10 (default: 3). Nodes can be added later, never removed.'
        )
        .option(
          '--collection-name <name>',
          'Name of the default collection (default: default-collection).'
        )
        .option(
          '--vector-size <size>',
          'Vector size for the default collection, at least 1 (default: 1).'
        )
        .addOption(
          new Option(
            '--distance <distance>',
            'Distance for the default collection (default: cosine).'
          ).choices(['cosine', 'euclid', 'dot', 'manhattan'])
        )
        .option(
          '--shard-number <shards>',
          'Shard number for the default collection, at least 1 (default: 1).'
        )
        .option(
          '--replication-factor <replicas>',
          'Replication factor for the default collection, at least 3 (default: 3).'
        )
        .option(
          '--encrypt-disk',
          'Encrypt the disks with AES-256. Set once at create and cannot be turned off.'
        ),
      VECTOR_DB_DEFAULT_WAIT_TIMEOUT,
      'Wait until the database is running; the default collection is created just after.'
    )
  ).action(
    async (options: TirVectorDbCreateOptions, commandInstance: Command) => {
      write(await service.create(options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('resize <vectorDbId>')
      .description(
        'Grow the disk of every node. A larger disk bills per GB-month on every node and cannot shrink.'
      )
      .requiredOption(
        '--disk <GB>',
        'New disk size in GB per node, at least the current size and up to 1000. Bills per GB-month, stopped or not.'
      )
  ).action(
    async (
      vectorDbId: string,
      options: TirVectorDbResizeOptions,
      commandInstance: Command
    ) => {
      write(await service.resize(vectorDbId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('scale <vectorDbId>')
      .description(
        'Add nodes. They bill now and cannot be removed. Asks first and shows the price.'
      )
      .requiredOption(
        '--nodes <nodes>',
        'New node count, 3 to 10 and above the current count.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      vectorDbId: string,
      options: TirVectorDbScaleOptions,
      commandInstance: Command
    ) => {
      write(await service.scale(vectorDbId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('start <vectorDbId>')
        .description(
          'Start a stopped vector database. Compute billing resumes.'
        ),
      VECTOR_DB_DEFAULT_WAIT_TIMEOUT
    )
  ).action(
    async (
      vectorDbId: string,
      options: TirVectorDbStateOptions,
      commandInstance: Command
    ) => {
      write(await service.start(vectorDbId, options), commandInstance);
    }
  );

  addTirContextOptions(
    addWaitOptions(
      command
        .command('stop <vectorDbId>')
        .description(
          'Stop a vector database. Compute billing stops; disks and snapshots stay and stay billed.'
        ),
      VECTOR_DB_DEFAULT_WAIT_TIMEOUT,
      'Wait until the database is stopped, so a following start does not race it.'
    )
  ).action(
    async (
      vectorDbId: string,
      options: TirVectorDbStateOptions,
      commandInstance: Command
    ) => {
      write(await service.stop(vectorDbId, options), commandInstance);
    }
  );

  addTirContextOptions(
    command
      .command('delete <vectorDbId>')
      .description(
        'Delete a vector database, every collection and every snapshot. All charges stop when the delete succeeds.'
      )
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      vectorDbId: string,
      options: TirVectorDbDeleteOptions,
      commandInstance: Command
    ) => {
      write(await service.delete(vectorDbId, options), commandInstance);
    }
  );

  const snapshot = new Command('snapshot').description(
    'Point-in-time copies of every collection.'
  );
  addTirContextOptions(
    snapshot
      .command('list <vectorDbId>')
      .description('List snapshots, newest first.')
  ).action(
    async (
      vectorDbId: string,
      options: TirVectorDbContextOptions,
      commandInstance: Command
    ) => {
      write(await service.snapshotList(vectorDbId, options), commandInstance);
    }
  );
  addTirContextOptions(
    addWaitOptions(
      snapshot
        .command('create <vectorDbId>')
        .description(
          'Take a snapshot of every collection. It is billed by its size per month until deleted.'
        ),
      VECTOR_DB_SNAPSHOT_CREATE_WAIT_TIMEOUT,
      'Wait until the snapshot is created.'
    )
  ).action(
    async (
      vectorDbId: string,
      options: TirVectorDbStateOptions,
      commandInstance: Command
    ) => {
      write(await service.snapshotCreate(vectorDbId, options), commandInstance);
    }
  );
  addTirContextOptions(
    addWaitOptions(
      snapshot
        .command('restore <vectorDbId> <snapshotId>')
        .description(
          'Restore a created snapshot onto the database. Data written since the snapshot is lost; scaling and the dashboard are blocked while it restores. A snapshot taken before a scale-up may fail to restore.'
        )
        .option('--force', 'Skip the confirmation prompt.'),
      VECTOR_DB_SNAPSHOT_RESTORE_WAIT_TIMEOUT,
      'Wait until the database is running again.'
    )
  ).action(
    async (
      vectorDbId: string,
      snapshotId: string,
      options: TirVectorDbSnapshotRestoreOptions,
      commandInstance: Command
    ) => {
      write(
        await service.snapshotRestore(vectorDbId, snapshotId, options),
        commandInstance
      );
    }
  );
  addTirContextOptions(
    snapshot
      .command('delete <vectorDbId> <snapshotId>')
      .description("Delete a snapshot's stored copy and end its charge.")
      .option('--force', 'Skip the confirmation prompt.')
  ).action(
    async (
      vectorDbId: string,
      snapshotId: string,
      options: TirVectorDbSnapshotDeleteOptions,
      commandInstance: Command
    ) => {
      write(
        await service.snapshotDelete(vectorDbId, snapshotId, options),
        commandInstance
      );
    }
  );
  snapshot.action(() => {
    snapshot.outputHelp();
  });
  command.addCommand(snapshot);

  const metric = new Command('metric').description(
    'Monitoring for a running vector database.'
  );
  addTirContextOptions(
    metric
      .command('list <vectorDbId>')
      .description(
        'Show the overview counts: cluster peers, collections and vectors.'
      )
  ).action(
    async (
      vectorDbId: string,
      options: TirVectorDbContextOptions,
      commandInstance: Command
    ) => {
      write(await service.metricList(vectorDbId, options), commandInstance);
    }
  );
  addTirContextOptions(
    metric
      .command('get <vectorDbId>')
      .description(
        'Show one metric series. Hardware metrics are per node; service metrics are one series. Use --json for the series.'
      )
      .addOption(
        new Option(
          '--metric <metric>',
          'Metric to read: cpu_utilization, memory_used, rest_requests, rest_failed_requests, rest_avg_duration_seconds, grpc_requests, grpc_failed_requests, grpc_avg_duration_seconds or pending_operations.'
        )
          .choices([...TIR_VECTOR_DB_METRIC_NAMES])
          .makeOptionMandatory()
      )
      .addOption(
        new Option('--interval <interval>', 'Window.')
          .choices([...TIR_VECTOR_DB_INTERVALS])
          .default('5m')
      )
  ).action(
    async (
      vectorDbId: string,
      options: TirVectorDbMetricGetOptions,
      commandInstance: Command
    ) => {
      write(await service.metricGet(vectorDbId, options), commandInstance);
    }
  );
  metric.action(() => {
    metric.outputHelp();
  });
  command.addCommand(metric);

  const credential = new Command('credential').description(
    'The endpoint and API keys of a vector database.'
  );
  addTirContextOptions(
    credential
      .command('get <vectorDbId>')
      .description(
        'Print the endpoint, dashboard URL and both API keys. Keep keys out of source code and shell history.'
      )
  ).action(
    async (
      vectorDbId: string,
      options: TirVectorDbContextOptions,
      commandInstance: Command
    ) => {
      write(await service.credentialGet(vectorDbId, options), commandInstance);
    }
  );
  credential.action(() => {
    credential.outputHelp();
  });
  command.addCommand(credential);

  command.action(() => {
    command.outputHelp();
  });

  return command;
}
