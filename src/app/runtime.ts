import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

import { CliError, EXIT_CODES } from '../core/errors.js';
import type { ApiClientOptions } from '../http/index.js';
import { createSetupSystem, type SetupSystem } from '../setup/index.js';
import {
  ApiCredentialValidator,
  ConfigStore,
  type CredentialValidator,
  type ResolvedAccountCredentials,
  type ResolvedCredentials,
  type ResolvedTirCredentials
} from '../config/index.js';
import { createMyAccountTransport } from '../myaccount/api.js';
import { ImageApiClient, type ImageClient } from '../myaccount/image/index.js';
import { DbaasApiClient, type DbaasClient } from '../myaccount/dbaas/index.js';
import {
  LoadBalancerApiClient,
  type LoadBalancerClient
} from '../myaccount/load-balancer/index.js';
import { NodeApiClient, type NodeClient } from '../myaccount/node/index.js';
import {
  ProjectApiClient,
  type ProjectClient
} from '../myaccount/project/index.js';
import {
  ReservedIpApiClient,
  type ReservedIpClient
} from '../myaccount/reserved-ip/index.js';
import {
  SecurityGroupApiClient,
  type SecurityGroupClient
} from '../myaccount/security-group/index.js';
import {
  SshKeyApiClient,
  type SshKeyClient
} from '../myaccount/ssh-key/index.js';
import { SslApiClient, type SslClient } from '../myaccount/ssl/index.js';
import {
  SupportTicketApiClient,
  type SupportTicketClient
} from '../myaccount/support-ticket/index.js';
import {
  VolumeApiClient,
  type VolumeClient
} from '../myaccount/volume/index.js';
import { VpcApiClient, type VpcClient } from '../myaccount/vpc/index.js';
import {
  TirAccountApiClient,
  type TirAccountClient
} from '../tir/account/index.js';
import { createTirTransport } from '../tir/api.js';
import {
  TirProjectApiClient,
  type TirProjectClient
} from '../tir/project/index.js';
import { TirImageApiClient, type TirImageClient } from '../tir/image/index.js';
import { TirPlanApiClient, type TirPlanClient } from '../tir/plan/index.js';
import { EosApiClient, type EosClient } from '../myaccount/eos/index.js';
import { TirSfsApiClient, type TirSfsClient } from '../tir/sfs/index.js';
import { TirPfsApiClient, type TirPfsClient } from '../tir/pfs/index.js';
import {
  TirDatasetApiClient,
  type TirDatasetClient
} from '../tir/dataset/index.js';
import {
  TirRegistryApiClient,
  type TirRegistryClient
} from '../tir/registry/index.js';
import {
  TirSshKeyApiClient,
  type TirSshKeyClient
} from '../tir/ssh-key/index.js';
import {
  TirSecurityGroupApiClient,
  type TirSecurityGroupClient
} from '../tir/security-group/index.js';
import {
  TirReservedIpApiClient,
  type TirReservedIpClient
} from '../tir/reserved-ip/index.js';
import { TirVpcApiClient, type TirVpcClient } from '../tir/vpc/index.js';
import {
  TirStartupScriptApiClient,
  type TirStartupScriptClient
} from '../tir/startup-script/index.js';
import {
  TirNotebookApiClient,
  type TirNotebookClient
} from '../tir/notebook/index.js';
import {
  TirTrainingClusterApiClient,
  type TirTrainingClusterClient
} from '../tir/training-cluster/index.js';
import { TirAlertApiClient, type TirAlertClient } from '../tir/alert/index.js';
import { TirTokenApiClient, type TirTokenClient } from '../tir/token/index.js';
import {
  TirKubernetesApiClient,
  type TirKubernetesClient
} from '../tir/kubernetes/index.js';
import {
  TirTokenFactoryApiClient,
  type TirTokenFactoryClient
} from '../tir/token-factory/index.js';
import {
  TirVectorDbApiClient,
  type TirVectorDbClient
} from '../tir/vector-db/index.js';
import {
  TirParameterGroupApiClient,
  type TirParameterGroupClient
} from '../tir/parameter-group/index.js';
import {
  TirDatabaseApiClient,
  type TirDatabaseClient
} from '../tir/database/index.js';
import {
  TirModelLibraryApiClient,
  type TirModelLibraryClient
} from '../tir/model-library/index.js';
import { TirModelApiClient, type TirModelClient } from '../tir/model/index.js';
import {
  TirExternalIntegrationApiClient,
  type TirExternalIntegrationClient
} from '../tir/external-integration/index.js';
import {
  TirEndpointApiClient,
  type TirEndpointClient
} from '../tir/endpoint/index.js';
import {
  TirAutoscaleGroupApiClient,
  type TirAutoscaleGroupClient
} from '../tir/autoscale-group/index.js';
import {
  TirVmSnapshotApiClient,
  type TirVmSnapshotClient
} from '../tir/vm-snapshot/index.js';
import {
  TirLoadBalancerApiClient,
  type TirLoadBalancerClient
} from '../tir/load-balancer/index.js';
import {
  TirFirewallApiClient,
  type TirFirewallClient
} from '../tir/firewall/index.js';
import {
  TirPrivateClusterApiClient,
  type TirPrivateClusterClient
} from '../tir/private-cluster/index.js';

export interface OutputWriter {
  write(chunk: string): void;
}

export interface CliRuntime {
  confirm(message: string): Promise<boolean>;
  createImageClient(credentials: ResolvedCredentials): ImageClient;
  createDbaasClient(credentials: ResolvedCredentials): DbaasClient;
  createLoadBalancerClient(
    credentials: ResolvedCredentials
  ): LoadBalancerClient;
  createNodeClient(credentials: ResolvedCredentials): NodeClient;
  createProjectClient(credentials: ResolvedAccountCredentials): ProjectClient;
  createReservedIpClient(credentials: ResolvedCredentials): ReservedIpClient;
  createSecurityGroupClient(
    credentials: ResolvedCredentials
  ): SecurityGroupClient;
  createSshKeyClient(credentials: ResolvedCredentials): SshKeyClient;
  createSslClient(credentials: ResolvedCredentials): SslClient;
  createSupportTicketClient(
    credentials: ResolvedCredentials
  ): SupportTicketClient;
  createVolumeClient(credentials: ResolvedCredentials): VolumeClient;
  createVpcClient(credentials: ResolvedCredentials): VpcClient;
  createTirAccountClient(credentials: ResolvedTirCredentials): TirAccountClient;
  createTirProjectClient(credentials: ResolvedTirCredentials): TirProjectClient;
  createTirImageClient(credentials: ResolvedTirCredentials): TirImageClient;
  createTirPlanClient(credentials: ResolvedTirCredentials): TirPlanClient;
  createEosClient(credentials: ResolvedCredentials): EosClient;
  createTirSfsClient(credentials: ResolvedTirCredentials): TirSfsClient;
  createTirPfsClient(credentials: ResolvedTirCredentials): TirPfsClient;
  createTirDatasetClient(credentials: ResolvedTirCredentials): TirDatasetClient;
  createTirRegistryClient(
    credentials: ResolvedTirCredentials
  ): TirRegistryClient;
  createTirSshKeyClient(credentials: ResolvedTirCredentials): TirSshKeyClient;
  createTirSecurityGroupClient(
    credentials: ResolvedTirCredentials
  ): TirSecurityGroupClient;
  createTirReservedIpClient(
    credentials: ResolvedTirCredentials
  ): TirReservedIpClient;
  createTirVpcClient(credentials: ResolvedTirCredentials): TirVpcClient;
  createTirStartupScriptClient(
    credentials: ResolvedTirCredentials
  ): TirStartupScriptClient;
  createTirNotebookClient(
    credentials: ResolvedTirCredentials
  ): TirNotebookClient;
  createTirTrainingClusterClient(
    credentials: ResolvedTirCredentials
  ): TirTrainingClusterClient;
  createTirAlertClient(credentials: ResolvedTirCredentials): TirAlertClient;
  createTirTokenClient(credentials: ResolvedTirCredentials): TirTokenClient;
  createTirKubernetesClient(
    credentials: ResolvedTirCredentials
  ): TirKubernetesClient;
  createTirTokenFactoryClient(
    credentials: ResolvedTirCredentials
  ): TirTokenFactoryClient;
  createTirVectorDbClient(
    credentials: ResolvedTirCredentials
  ): TirVectorDbClient;
  createTirParameterGroupClient(
    credentials: ResolvedTirCredentials
  ): TirParameterGroupClient;
  createTirDatabaseClient(
    credentials: ResolvedTirCredentials
  ): TirDatabaseClient;
  createTirModelLibraryClient(
    credentials: ResolvedTirCredentials
  ): TirModelLibraryClient;
  createTirModelClient(credentials: ResolvedTirCredentials): TirModelClient;
  createTirExternalIntegrationClient(
    credentials: ResolvedTirCredentials
  ): TirExternalIntegrationClient;
  createTirEndpointClient(
    credentials: ResolvedTirCredentials
  ): TirEndpointClient;
  createTirAutoscaleGroupClient(
    credentials: ResolvedTirCredentials
  ): TirAutoscaleGroupClient;
  createTirVmSnapshotClient(
    credentials: ResolvedTirCredentials
  ): TirVmSnapshotClient;
  createTirLoadBalancerClient(
    credentials: ResolvedTirCredentials
  ): TirLoadBalancerClient;
  createTirFirewallClient(
    credentials: ResolvedTirCredentials
  ): TirFirewallClient;
  createTirPrivateClusterClient(
    credentials: ResolvedTirCredentials
  ): TirPrivateClusterClient;
  credentialValidator: CredentialValidator;
  isInteractive: boolean;
  prompt(message: string): Promise<string>;
  // Like prompt, but what is typed is not shown (for keys and tokens).
  promptSecret(message: string): Promise<string>;
  setupSystem: SetupSystem;
  stderr: OutputWriter;
  stdout: OutputWriter;
  store: ConfigStore;
}

// Internal test hooks for pointing the compiled CLI at a fake API server.
export const MYACCOUNT_BASE_URL_ENV_VAR = 'E2ECTL_MYACCOUNT_BASE_URL';
export const TIR_BASE_URL_ENV_VAR = 'E2ECTL_TIR_BASE_URL';

export function createRuntime(): CliRuntime {
  const apiClientOptions = readApiClientOptions(MYACCOUNT_BASE_URL_ENV_VAR);
  const tirApiClientOptions = readApiClientOptions(TIR_BASE_URL_ENV_VAR);

  return {
    confirm: promptForConfirmation,
    createImageClient: (credentials) =>
      new ImageApiClient(
        createMyAccountTransport(credentials, apiClientOptions)
      ),
    createDbaasClient: (credentials) =>
      new DbaasApiClient(
        createMyAccountTransport(credentials, apiClientOptions)
      ),
    createLoadBalancerClient: (credentials) =>
      new LoadBalancerApiClient(
        createMyAccountTransport(credentials, apiClientOptions)
      ),
    createNodeClient: (credentials) =>
      new NodeApiClient(
        createMyAccountTransport(credentials, apiClientOptions)
      ),
    createProjectClient: (credentials) =>
      new ProjectApiClient(
        createMyAccountTransport(credentials, apiClientOptions)
      ),
    createReservedIpClient: (credentials) =>
      new ReservedIpApiClient(
        createMyAccountTransport(credentials, apiClientOptions)
      ),
    createSecurityGroupClient: (credentials) =>
      new SecurityGroupApiClient(
        createMyAccountTransport(credentials, apiClientOptions)
      ),
    createSshKeyClient: (credentials) =>
      new SshKeyApiClient(
        createMyAccountTransport(credentials, apiClientOptions)
      ),
    createSslClient: (credentials) =>
      new SslApiClient(createMyAccountTransport(credentials, apiClientOptions)),
    createSupportTicketClient: (credentials) =>
      new SupportTicketApiClient(
        createMyAccountTransport(credentials, apiClientOptions)
      ),
    createVolumeClient: (credentials) =>
      new VolumeApiClient(
        createMyAccountTransport(credentials, apiClientOptions)
      ),
    createVpcClient: (credentials) =>
      new VpcApiClient(createMyAccountTransport(credentials, apiClientOptions)),
    createTirAccountClient: (credentials) =>
      new TirAccountApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirProjectClient: (credentials) =>
      new TirProjectApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirImageClient: (credentials) =>
      new TirImageApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirPlanClient: (credentials) =>
      new TirPlanApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createEosClient: (credentials) =>
      new EosApiClient(createMyAccountTransport(credentials, apiClientOptions)),
    createTirSfsClient: (credentials) =>
      new TirSfsApiClient(createTirTransport(credentials, tirApiClientOptions)),
    createTirPfsClient: (credentials) =>
      new TirPfsApiClient(createTirTransport(credentials, tirApiClientOptions)),
    createTirDatasetClient: (credentials) =>
      new TirDatasetApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirRegistryClient: (credentials) =>
      new TirRegistryApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirSshKeyClient: (credentials) =>
      new TirSshKeyApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirSecurityGroupClient: (credentials) =>
      new TirSecurityGroupApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirReservedIpClient: (credentials) =>
      new TirReservedIpApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirVpcClient: (credentials) =>
      new TirVpcApiClient(createTirTransport(credentials, tirApiClientOptions)),
    createTirStartupScriptClient: (credentials) =>
      new TirStartupScriptApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirNotebookClient: (credentials) =>
      new TirNotebookApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirTrainingClusterClient: (credentials) =>
      new TirTrainingClusterApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirAlertClient: (credentials) =>
      new TirAlertApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirTokenClient: (credentials) =>
      new TirTokenApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirKubernetesClient: (credentials) =>
      new TirKubernetesApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirTokenFactoryClient: (credentials) =>
      new TirTokenFactoryApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirVectorDbClient: (credentials) =>
      new TirVectorDbApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirParameterGroupClient: (credentials) =>
      new TirParameterGroupApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirDatabaseClient: (credentials) =>
      new TirDatabaseApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirModelLibraryClient: (credentials) =>
      new TirModelLibraryApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirModelClient: (credentials) =>
      new TirModelApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirExternalIntegrationClient: (credentials) =>
      new TirExternalIntegrationApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirEndpointClient: (credentials) =>
      new TirEndpointApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirAutoscaleGroupClient: (credentials) =>
      new TirAutoscaleGroupApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirVmSnapshotClient: (credentials) =>
      new TirVmSnapshotApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirLoadBalancerClient: (credentials) =>
      new TirLoadBalancerApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirFirewallClient: (credentials) =>
      new TirFirewallApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    createTirPrivateClusterClient: (credentials) =>
      new TirPrivateClusterApiClient(
        createTirTransport(credentials, tirApiClientOptions)
      ),
    credentialValidator: new ApiCredentialValidator((credentials) =>
      createMyAccountTransport(credentials, apiClientOptions)
    ),
    // Questions are written to stderr, so that is the stream that must be a
    // terminal; stdout may be piped (for example to jq).
    isInteractive: Boolean(process.stdin.isTTY && process.stderr.isTTY),
    prompt: promptForInput,
    promptSecret: promptForSecret,
    setupSystem: createSetupSystem(),
    stderr: process.stderr,
    stdout: process.stdout,
    store: new ConfigStore()
  };
}

function readApiClientOptions(
  envVarName: string,
  env: NodeJS.ProcessEnv = process.env
): ApiClientOptions {
  const baseUrl = env[envVarName]?.trim();

  return baseUrl === undefined || baseUrl.length === 0 ? {} : { baseUrl };
}

async function promptForConfirmation(message: string): Promise<boolean> {
  const prompt = `${message} [y/N] `;
  const answer = await promptForInput(prompt);
  return /^(y|yes)$/i.test(answer.trim());
}

// Questions go to stderr, so stdout holds only the command's output.
async function promptForInput(message: string): Promise<string> {
  const readline = createInterface({
    input: process.stdin,
    output: process.stderr
  });

  try {
    return await readline.question(message);
  } catch (error: unknown) {
    throw toCancelledError(error);
  } finally {
    readline.close();
  }
}

// Ctrl+C or Ctrl+D at a question ends the command plainly.
function toCancelledError(error: unknown): unknown {
  if (error instanceof Error && error.name === 'AbortError') {
    return new CliError('Cancelled.', {
      code: 'CANCELLED',
      exitCode: EXIT_CODES.general
    });
  }

  return error;
}

// Shows the question, then hides the answer while it is typed.
async function promptForSecret(message: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      if (!muted) {
        process.stderr.write(chunk);
      }
      callback();
    }
  });
  const readline = createInterface({
    input: process.stdin,
    output,
    terminal: true
  });

  try {
    const answer = readline.question(message);
    muted = true;
    return await answer;
  } catch (error: unknown) {
    throw toCancelledError(error);
  } finally {
    readline.close();
    process.stderr.write('\n');
  }
}
