const readlineMocks = vi.hoisted(() => {
  const question = vi.fn();
  const close = vi.fn();
  const createInterface = vi.fn(() => ({
    close,
    question
  }));

  return {
    close,
    createInterface,
    question
  };
});

vi.mock('node:readline/promises', () => ({
  createInterface: readlineMocks.createInterface
}));

import { ConfigStore } from '../../../src/config/index.js';
import {
  createRuntime,
  MYACCOUNT_BASE_URL_ENV_VAR
} from '../../../src/app/runtime.js';
import {
  ApiCredentialValidator,
  type ResolvedAccountCredentials,
  type ResolvedCredentials,
  type ResolvedTirCredentials
} from '../../../src/config/index.js';
import { HttpTransport } from '../../../src/http/index.js';
import { TirAccountApiClient } from '../../../src/tir/account/index.js';
import { TirAlertApiClient } from '../../../src/tir/alert/index.js';
import { TirDatasetApiClient } from '../../../src/tir/dataset/index.js';
import { TirImageApiClient } from '../../../src/tir/image/index.js';
import { TirKubernetesApiClient } from '../../../src/tir/kubernetes/index.js';
import { TirNotebookApiClient } from '../../../src/tir/notebook/index.js';
import { TirPfsApiClient } from '../../../src/tir/pfs/index.js';
import { TirPlanApiClient } from '../../../src/tir/plan/index.js';
import { TirProjectApiClient } from '../../../src/tir/project/index.js';
import { TirRegistryApiClient } from '../../../src/tir/registry/index.js';
import { TirReservedIpApiClient } from '../../../src/tir/reserved-ip/index.js';
import { TirSecurityGroupApiClient } from '../../../src/tir/security-group/index.js';
import { TirSfsApiClient } from '../../../src/tir/sfs/index.js';
import { TirSshKeyApiClient } from '../../../src/tir/ssh-key/index.js';
import { TirStartupScriptApiClient } from '../../../src/tir/startup-script/index.js';
import { TirTokenApiClient } from '../../../src/tir/token/index.js';
import { TirTrainingClusterApiClient } from '../../../src/tir/training-cluster/index.js';
import { TirVpcApiClient } from '../../../src/tir/vpc/index.js';
import { ImageApiClient } from '../../../src/myaccount/image/index.js';
import { NodeApiClient } from '../../../src/myaccount/node/index.js';
import { ProjectApiClient } from '../../../src/myaccount/project/index.js';
import { ReservedIpApiClient } from '../../../src/myaccount/reserved-ip/index.js';
import { SecurityGroupApiClient } from '../../../src/myaccount/security-group/index.js';
import { SshKeyApiClient } from '../../../src/myaccount/ssh-key/index.js';
import { VolumeApiClient } from '../../../src/myaccount/volume/index.js';
import { VpcApiClient } from '../../../src/myaccount/vpc/index.js';
import { DbaasApiClient } from '../../../src/myaccount/dbaas/index.js';
import { EosApiClient } from '../../../src/myaccount/eos/index.js';
import { LoadBalancerApiClient } from '../../../src/myaccount/load-balancer/index.js';
import { SslApiClient } from '../../../src/myaccount/ssl/index.js';
import { SupportTicketApiClient } from '../../../src/myaccount/support-ticket/index.js';
import { TirAutoscaleGroupApiClient } from '../../../src/tir/autoscale-group/index.js';
import { TirDatabaseApiClient } from '../../../src/tir/database/index.js';
import { TirEndpointApiClient } from '../../../src/tir/endpoint/index.js';
import { TirExternalIntegrationApiClient } from '../../../src/tir/external-integration/index.js';
import { TirFirewallApiClient } from '../../../src/tir/firewall/index.js';
import { TirLoadBalancerApiClient } from '../../../src/tir/load-balancer/index.js';
import { TirModelApiClient } from '../../../src/tir/model/index.js';
import { TirModelLibraryApiClient } from '../../../src/tir/model-library/index.js';
import { TirParameterGroupApiClient } from '../../../src/tir/parameter-group/index.js';
import { TirPrivateClusterApiClient } from '../../../src/tir/private-cluster/index.js';
import { TirTokenFactoryApiClient } from '../../../src/tir/token-factory/index.js';
import { TirVectorDbApiClient } from '../../../src/tir/vector-db/index.js';
import { TirVmSnapshotApiClient } from '../../../src/tir/vm-snapshot/index.js';

describe('createRuntime', () => {
  const stdinTtyDescriptor = Object.getOwnPropertyDescriptor(
    process.stdin,
    'isTTY'
  );
  const stderrTtyDescriptor = Object.getOwnPropertyDescriptor(
    process.stderr,
    'isTTY'
  );

  afterEach(() => {
    readlineMocks.question.mockReset();
    readlineMocks.close.mockReset();
    readlineMocks.createInterface.mockClear();
    vi.unstubAllEnvs();

    if (stdinTtyDescriptor !== undefined) {
      Object.defineProperty(process.stdin, 'isTTY', stdinTtyDescriptor);
    }

    if (stderrTtyDescriptor !== undefined) {
      Object.defineProperty(process.stderr, 'isTTY', stderrTtyDescriptor);
    }
  });

  it('creates typed clients and runtime defaults', () => {
    vi.stubEnv(MYACCOUNT_BASE_URL_ENV_VAR, 'https://example.com/custom-base');
    Object.defineProperty(process.stdin, 'isTTY', {
      configurable: true,
      value: true
    });
    Object.defineProperty(process.stderr, 'isTTY', {
      configurable: true,
      value: true
    });

    const runtime = createRuntime();
    const resolvedCredentials: ResolvedCredentials = {
      profile: 'prod',
      api_key: 'api-key',
      auth_token: 'auth-token',
      location: 'Delhi',
      project_id: '12345'
    };
    const resolvedAccountCredentials: ResolvedAccountCredentials = {
      api_key: 'api-key',
      auth_token: 'auth-token'
    };

    expect(runtime.credentialValidator).toBeInstanceOf(ApiCredentialValidator);
    expect(runtime.store).toBeInstanceOf(ConfigStore);
    expect(runtime.isInteractive).toBe(true);

    const imageClient = runtime.createImageClient(resolvedCredentials);
    const nodeClient = runtime.createNodeClient(resolvedCredentials);
    const projectClient = runtime.createProjectClient(
      resolvedAccountCredentials
    );
    const reservedIpClient =
      runtime.createReservedIpClient(resolvedCredentials);
    const securityGroupClient =
      runtime.createSecurityGroupClient(resolvedCredentials);
    const sshKeyClient = runtime.createSshKeyClient(resolvedCredentials);
    const volumeClient = runtime.createVolumeClient(resolvedCredentials);
    const vpcClient = runtime.createVpcClient(resolvedCredentials);

    expect(imageClient).toBeInstanceOf(ImageApiClient);
    expect(nodeClient).toBeInstanceOf(NodeApiClient);
    expect(projectClient).toBeInstanceOf(ProjectApiClient);
    expect(reservedIpClient).toBeInstanceOf(ReservedIpApiClient);
    expect(securityGroupClient).toBeInstanceOf(SecurityGroupApiClient);
    expect(sshKeyClient).toBeInstanceOf(SshKeyApiClient);
    expect(volumeClient).toBeInstanceOf(VolumeApiClient);
    expect(vpcClient).toBeInstanceOf(VpcApiClient);

    const imageTransport = (
      imageClient as unknown as { transport: HttpTransport }
    ).transport as unknown as { baseUrl: string };

    expect(imageTransport).toBeInstanceOf(HttpTransport);
    expect(imageTransport.baseUrl).toBe('https://example.com/custom-base/');
  });

  it('creates every TIR client from TIR credentials', () => {
    const runtime = createRuntime();
    const credentials: ResolvedTirCredentials = {
      account_id: '91011',
      api_key: 'api-key',
      auth_token: 'auth-token',
      location: 'Delhi',
      profile: 'prod',
      project_id: '12345'
    };

    expect(runtime.createTirAccountClient(credentials)).toBeInstanceOf(
      TirAccountApiClient
    );
    expect(runtime.createTirProjectClient(credentials)).toBeInstanceOf(
      TirProjectApiClient
    );
    expect(runtime.createTirImageClient(credentials)).toBeInstanceOf(
      TirImageApiClient
    );
    expect(runtime.createTirPlanClient(credentials)).toBeInstanceOf(
      TirPlanApiClient
    );
    expect(runtime.createTirSfsClient(credentials)).toBeInstanceOf(
      TirSfsApiClient
    );
    expect(runtime.createTirPfsClient(credentials)).toBeInstanceOf(
      TirPfsApiClient
    );
    expect(runtime.createTirDatasetClient(credentials)).toBeInstanceOf(
      TirDatasetApiClient
    );
    expect(runtime.createTirRegistryClient(credentials)).toBeInstanceOf(
      TirRegistryApiClient
    );
    expect(runtime.createTirSshKeyClient(credentials)).toBeInstanceOf(
      TirSshKeyApiClient
    );
    expect(runtime.createTirSecurityGroupClient(credentials)).toBeInstanceOf(
      TirSecurityGroupApiClient
    );
    expect(runtime.createTirReservedIpClient(credentials)).toBeInstanceOf(
      TirReservedIpApiClient
    );
    expect(runtime.createTirVpcClient(credentials)).toBeInstanceOf(
      TirVpcApiClient
    );
    expect(runtime.createTirStartupScriptClient(credentials)).toBeInstanceOf(
      TirStartupScriptApiClient
    );
    expect(runtime.createTirNotebookClient(credentials)).toBeInstanceOf(
      TirNotebookApiClient
    );
    expect(runtime.createTirTrainingClusterClient(credentials)).toBeInstanceOf(
      TirTrainingClusterApiClient
    );
    expect(runtime.createTirAlertClient(credentials)).toBeInstanceOf(
      TirAlertApiClient
    );
    expect(runtime.createTirTokenClient(credentials)).toBeInstanceOf(
      TirTokenApiClient
    );
    expect(runtime.createTirKubernetesClient(credentials)).toBeInstanceOf(
      TirKubernetesApiClient
    );
  });

  it('creates the later MyAccount and TIR clients', () => {
    const runtime = createRuntime();
    const credentials: ResolvedCredentials = {
      api_key: 'api-key',
      auth_token: 'auth-token',
      location: 'Delhi',
      project_id: '12345'
    };
    const tirCredentials: ResolvedTirCredentials = {
      account_id: '91011',
      api_key: 'api-key',
      auth_token: 'auth-token',
      location: 'Delhi',
      project_id: '12345'
    };

    expect(runtime.createDbaasClient(credentials)).toBeInstanceOf(
      DbaasApiClient
    );
    expect(runtime.createEosClient(credentials)).toBeInstanceOf(EosApiClient);
    expect(runtime.createLoadBalancerClient(credentials)).toBeInstanceOf(
      LoadBalancerApiClient
    );
    expect(runtime.createSslClient(credentials)).toBeInstanceOf(SslApiClient);
    expect(runtime.createSupportTicketClient(credentials)).toBeInstanceOf(
      SupportTicketApiClient
    );
    expect(
      runtime.createTirAutoscaleGroupClient(tirCredentials)
    ).toBeInstanceOf(TirAutoscaleGroupApiClient);
    expect(runtime.createTirDatabaseClient(tirCredentials)).toBeInstanceOf(
      TirDatabaseApiClient
    );
    expect(runtime.createTirEndpointClient(tirCredentials)).toBeInstanceOf(
      TirEndpointApiClient
    );
    expect(
      runtime.createTirExternalIntegrationClient(tirCredentials)
    ).toBeInstanceOf(TirExternalIntegrationApiClient);
    expect(runtime.createTirFirewallClient(tirCredentials)).toBeInstanceOf(
      TirFirewallApiClient
    );
    expect(runtime.createTirLoadBalancerClient(tirCredentials)).toBeInstanceOf(
      TirLoadBalancerApiClient
    );
    expect(runtime.createTirModelClient(tirCredentials)).toBeInstanceOf(
      TirModelApiClient
    );
    expect(runtime.createTirModelLibraryClient(tirCredentials)).toBeInstanceOf(
      TirModelLibraryApiClient
    );
    expect(
      runtime.createTirParameterGroupClient(tirCredentials)
    ).toBeInstanceOf(TirParameterGroupApiClient);
    expect(
      runtime.createTirPrivateClusterClient(tirCredentials)
    ).toBeInstanceOf(TirPrivateClusterApiClient);
    expect(runtime.createTirTokenFactoryClient(tirCredentials)).toBeInstanceOf(
      TirTokenFactoryApiClient
    );
    expect(runtime.createTirVectorDbClient(tirCredentials)).toBeInstanceOf(
      TirVectorDbApiClient
    );
    expect(runtime.createTirVmSnapshotClient(tirCredentials)).toBeInstanceOf(
      TirVmSnapshotApiClient
    );
  });

  it('computes a non-interactive runtime when either tty is missing', () => {
    Object.defineProperty(process.stdin, 'isTTY', {
      configurable: true,
      value: true
    });
    Object.defineProperty(process.stderr, 'isTTY', {
      configurable: true,
      value: false
    });

    expect(createRuntime().isInteractive).toBe(false);
  });

  // Questions go to stderr, so piping stdout (for example to jq) still lets
  // the CLI ask.
  it('stays interactive when only stdout is piped', () => {
    Object.defineProperty(process.stdin, 'isTTY', {
      configurable: true,
      value: true
    });
    Object.defineProperty(process.stderr, 'isTTY', {
      configurable: true,
      value: true
    });
    const stdoutTty = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    Object.defineProperty(process.stdout, 'isTTY', {
      configurable: true,
      value: false
    });

    try {
      expect(createRuntime().isInteractive).toBe(true);
    } finally {
      if (stdoutTty === undefined) {
        Reflect.deleteProperty(process.stdout, 'isTTY');
      } else {
        Object.defineProperty(process.stdout, 'isTTY', stdoutTty);
      }
    }
  });

  it('ends a command with CANCELLED when a question is interrupted', async () => {
    const aborted = Object.assign(new Error('aborted'), { name: 'AbortError' });
    readlineMocks.question
      .mockRejectedValueOnce(aborted)
      .mockRejectedValueOnce(aborted);
    const runtime = createRuntime();

    for (const ask of [
      runtime.prompt('Enter value: '),
      runtime.confirm('Continue?')
    ]) {
      await expect(ask).rejects.toMatchObject({
        code: 'CANCELLED',
        exitCode: 1
      });
    }
  });

  it('prompts for input, confirms yes answers, and closes readline handles', async () => {
    readlineMocks.question
      .mockResolvedValueOnce('hello')
      .mockResolvedValueOnce(' yes ')
      .mockResolvedValueOnce('no');

    const runtime = createRuntime();

    await expect(runtime.prompt('Enter value: ')).resolves.toBe('hello');
    await expect(runtime.confirm('Continue?')).resolves.toBe(true);
    await expect(runtime.confirm('Continue?')).resolves.toBe(false);

    expect(readlineMocks.createInterface).toHaveBeenCalledTimes(3);
    expect(readlineMocks.question).toHaveBeenNthCalledWith(1, 'Enter value: ');
    expect(readlineMocks.question).toHaveBeenNthCalledWith(
      2,
      'Continue? [y/N] '
    );
    expect(readlineMocks.question).toHaveBeenNthCalledWith(
      3,
      'Continue? [y/N] '
    );
    expect(readlineMocks.close).toHaveBeenCalledTimes(3);
  });
});
