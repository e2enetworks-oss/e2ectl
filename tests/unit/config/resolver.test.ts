import {
  resolveAccountCredentials,
  resolveCredentials,
  resolveStoredTirCredentials
} from '../../../src/config/resolver.js';
import type { ConfigFile, ProfileConfig } from '../../../src/config/index.js';
import { CliError, EXIT_CODES } from '../../../src/core/errors.js';

describe('resolveCredentials', () => {
  const config: ConfigFile = {
    profiles: {
      prod: {
        api_key: 'api-prod',
        auth_token: 'auth-prod',
        myaccount: { location: 'Delhi', project_id: '123' }
      }
    },
    default: 'prod'
  };

  it('returns auth and default context from the saved default profile', () => {
    const result = resolveCredentials({
      config,
      configPath: '/tmp/config.json',
      env: {}
    });

    expect(result).toEqual({
      api_key: 'api-prod',
      auth_token: 'auth-prod',
      project_id: '123',
      location: 'Delhi',
      profile: 'prod'
    });
  });

  it('applies flag and env context overrides on top of saved auth', () => {
    const result = resolveCredentials({
      profile: 'prod',
      config,
      env: {
        E2E_MYACCOUNT_LOCATION: 'Chennai'
      },
      projectId: '456'
    });

    expect(result.project_id).toBe('456');
    expect(result.location).toBe('Chennai');
    expect(result.api_key).toBe('api-prod');
  });

  it('uses environment auth and context without a saved profile', () => {
    const result = resolveCredentials({
      config: { profiles: {} },
      env: {
        E2E_API_KEY: 'api-env',
        E2E_AUTH_TOKEN: 'auth-env',
        E2E_MYACCOUNT_PROJECT_ID: '789',
        E2E_MYACCOUNT_LOCATION: 'Chennai'
      }
    });

    expect(result).toEqual({
      api_key: 'api-env',
      auth_token: 'auth-env',
      project_id: '789',
      location: 'Chennai'
    });
    expect(result.profile).toBeUndefined();
  });

  it('returns project-scoped environment credentials without adding a profile when no profile is involved', () => {
    const result = resolveCredentials({
      config: { profiles: {} },
      env: {
        E2E_API_KEY: 'api-env',
        E2E_AUTH_TOKEN: 'auth-env',
        E2E_MYACCOUNT_PROJECT_ID: '790',
        E2E_MYACCOUNT_LOCATION: 'Delhi'
      }
    });

    expect(result).toEqual({
      api_key: 'api-env',
      auth_token: 'auth-env',
      location: 'Delhi',
      project_id: '790'
    });
  });

  it('throws an actionable error when auth is incomplete', () => {
    expect(() =>
      resolveCredentials({
        config: { profiles: {} },
        configPath: '/tmp/config.json',
        env: {
          E2E_API_KEY: 'api-env'
        }
      })
    ).toThrowError(/Unable to resolve MyAccount authentication/);
  });

  it('omits config-path details when auth resolution fails without a config file path', () => {
    const error = captureCliError(() =>
      resolveCredentials({
        profile: 'prod',
        config: {
          profiles: {
            prod: {
              api_key: 'api-prod'
            } as ProfileConfig
          }
        },
        env: {}
      })
    );

    expect(error.code).toBe('MISSING_AUTH_CREDENTIALS');
    expect(error.details).toEqual([
      'Missing required auth values: auth_token',
      'Resolved profile: prod',
      'Expected environment variables: E2E_AUTH_TOKEN'
    ]);
  });

  it('throws an actionable error when context is missing', () => {
    expect(() =>
      resolveCredentials({
        config: {
          profiles: {
            prod: {
              api_key: 'api-prod',
              auth_token: 'auth-prod'
            }
          },
          default: 'prod'
        },
        configPath: '/tmp/config.json',
        env: {}
      })
    ).toThrowError(/No MyAccount project and location chosen/);
  });

  it('omits config-path details when context resolution fails without a config file path', () => {
    const error = captureCliError(() =>
      resolveCredentials({
        config: {
          profiles: {}
        },
        env: {
          E2E_API_KEY: 'api-env',
          E2E_AUTH_TOKEN: 'auth-env'
        },
        location: 'Delhi'
      })
    );

    expect(error.code).toBe('MISSING_REQUEST_CONTEXT');
    expect(error.details).toEqual([
      'Missing required context values: project_id',
      'No profile was chosen and no default profile exists.',
      'Expected environment variables: E2E_MYACCOUNT_PROJECT_ID',
      'Command flags: --project-id <unset>, --location Delhi'
    ]);
  });

  it('throws when the requested profile does not exist', () => {
    const error = captureCliError(() =>
      resolveCredentials({
        profile: 'missing',
        config,
        configPath: '/tmp/config.json',
        env: {
          E2E_API_KEY: 'api-env',
          E2E_AUTH_TOKEN: 'auth-env',
          E2E_MYACCOUNT_LOCATION: 'Delhi',
          E2E_MYACCOUNT_PROJECT_ID: '98765'
        }
      })
    );

    expect(error.message).toBe('Profile "missing" was not found.');
    expect(error.code).toBe('PROFILE_NOT_FOUND');
    expect(error.exitCode).toBe(EXIT_CODES.config);
  });

  it('prefers environment auth over the saved default profile auth', () => {
    const result = resolveCredentials({
      config,
      env: {
        E2E_API_KEY: 'api-env',
        E2E_AUTH_TOKEN: 'auth-env',
        E2E_MYACCOUNT_PROJECT_ID: '456',
        E2E_MYACCOUNT_LOCATION: 'Chennai'
      }
    });

    expect(result).toEqual({
      profile: 'prod',
      api_key: 'api-env',
      auth_token: 'auth-env',
      project_id: '456',
      location: 'Chennai'
    });
  });

  it('reports mixed auth when the key and token come from different places', () => {
    const result = resolveCredentials({
      config,
      env: { E2E_API_KEY: 'api-env' }
    });

    expect(result.api_key).toBe('api-env');
    expect(result.auth_token).toBe('auth-prod');
  });

  it('ignores a stale default profile when env auth and env context are complete', () => {
    const result = resolveCredentials({
      config: {
        profiles: {},
        default: 'missing'
      },
      configPath: '/tmp/config.json',
      env: {
        E2E_API_KEY: 'api-env',
        E2E_AUTH_TOKEN: 'auth-env',
        E2E_MYACCOUNT_LOCATION: 'Delhi',
        E2E_MYACCOUNT_PROJECT_ID: '98765'
      }
    });

    expect(result).toEqual({
      api_key: 'api-env',
      auth_token: 'auth-env',
      project_id: '98765',
      location: 'Delhi'
    });
  });

  it('ignores a stale default profile when env auth and flag context are complete', () => {
    const result = resolveCredentials({
      config: {
        profiles: {},
        default: 'missing'
      },
      configPath: '/tmp/config.json',
      env: {
        E2E_API_KEY: 'api-env',
        E2E_AUTH_TOKEN: 'auth-env'
      },
      location: 'Chennai',
      projectId: '789'
    });

    expect(result).toEqual({
      api_key: 'api-env',
      auth_token: 'auth-env',
      project_id: '789',
      location: 'Chennai'
    });
  });

  it('throws a targeted config error when a stale default profile cannot be bypassed', () => {
    const error = captureCliError(() =>
      resolveCredentials({
        config: {
          profiles: {},
          default: 'missing'
        },
        configPath: '/tmp/config.json',
        env: {
          E2E_API_KEY: 'api-env',
          E2E_AUTH_TOKEN: 'auth-env'
        }
      })
    );

    expect(error.message).toBe('Default profile "missing" is invalid.');
    expect(error.code).toBe('INVALID_DEFAULT_PROFILE');
    expect(error.exitCode).toBe(EXIT_CODES.config);
    expect(error.details).toEqual([
      'Unknown saved default profile: missing',
      'Missing required context values without a valid default profile: project_id, location',
      'Expected environment variables: E2E_MYACCOUNT_PROJECT_ID, E2E_MYACCOUNT_LOCATION',
      'Config path: /tmp/config.json'
    ]);
    expect(error.suggestion).toContain('configure');
  });

  it('includes flag details when a stale default profile still leaves auth unresolved', () => {
    const error = captureCliError(() =>
      resolveCredentials({
        config: {
          profiles: {},
          default: 'missing'
        },
        configPath: '/tmp/config.json',
        env: {},
        location: 'Delhi',
        projectId: '98765'
      })
    );

    expect(error.code).toBe('INVALID_DEFAULT_PROFILE');
    expect(error.details).toEqual(
      expect.arrayContaining([
        'Missing required auth values without a valid default profile: api_key, auth_token',
        'Command flags: --project-id 98765, --location Delhi',
        'Config path: /tmp/config.json'
      ])
    );
  });

  it('reports resolved profiles and config paths when saved auth is incomplete', () => {
    const error = captureCliError(() =>
      resolveCredentials({
        profile: 'prod',
        config: {
          profiles: {
            prod: {
              api_key: 'api-prod'
            } as ProfileConfig
          }
        },
        configPath: '/tmp/config.json',
        env: {}
      })
    );

    expect(error.code).toBe('MISSING_AUTH_CREDENTIALS');
    expect(error.details).toEqual([
      'Missing required auth values: auth_token',
      'Resolved profile: prod',
      'Expected environment variables: E2E_AUTH_TOKEN',
      'Config path: /tmp/config.json'
    ]);
  });

  it('reports resolved profiles, flags, and config paths when project context is incomplete', () => {
    const error = captureCliError(() =>
      resolveCredentials({
        profile: 'prod',
        config: {
          profiles: {
            prod: {
              api_key: 'api-prod',
              auth_token: 'auth-prod',
              myaccount: { project_id: '123' }
            }
          }
        },
        configPath: '/tmp/config.json',
        env: {},
        projectId: '123'
      })
    );

    expect(error.code).toBe('MISSING_REQUEST_CONTEXT');
    expect(error.details).toEqual([
      'Missing required context values: location',
      'Resolved profile: prod',
      'Expected environment variables: E2E_MYACCOUNT_LOCATION',
      'Command flags: --project-id 123, --location <unset>',
      'Config path: /tmp/config.json'
    ]);
  });

  it('validates numeric project ids and supported locations after resolution', () => {
    const projectError = captureCliError(() =>
      resolveCredentials({
        config: {
          profiles: {
            prod: {
              api_key: 'api-prod',
              auth_token: 'auth-prod',
              myaccount: { location: 'Delhi', project_id: 'abc' }
            }
          },
          default: 'prod'
        },
        env: {}
      })
    );
    const locationError = captureCliError(() =>
      resolveCredentials({
        config: {
          profiles: {
            prod: {
              api_key: 'api-prod',
              auth_token: 'auth-prod',
              myaccount: { location: 'Atlantis', project_id: '123' }
            }
          },
          default: 'prod'
        },
        env: {}
      })
    );

    expect(projectError.code).toBe('INVALID_NUMERIC_ID');
    expect(locationError.code).toBe('INVALID_LOCATION');
  });
});

describe('resolveAccountCredentials', () => {
  it('resolves account-scoped auth without requiring saved project context', () => {
    const result = resolveAccountCredentials({
      config: {
        profiles: {
          prod: {
            api_key: 'api-prod',
            auth_token: 'auth-prod'
          }
        },
        default: 'prod'
      },
      env: {}
    });

    expect(result).toEqual({
      profile: 'prod',
      api_key: 'api-prod',
      auth_token: 'auth-prod'
    });
  });

  it('returns account-scoped environment credentials with optional context and no profile', () => {
    const result = resolveAccountCredentials({
      config: {
        profiles: {}
      },
      env: {
        E2E_API_KEY: 'api-env',
        E2E_AUTH_TOKEN: 'auth-env',
        E2E_MYACCOUNT_PROJECT_ID: '123',
        E2E_MYACCOUNT_LOCATION: 'Chennai'
      }
    });

    expect(result).toEqual({
      api_key: 'api-env',
      auth_token: 'auth-env',
      location: 'Chennai',
      project_id: '123'
    });
  });

  it('carries optional saved context when it exists so account commands can reflect the CLI default project', () => {
    const result = resolveAccountCredentials({
      config: {
        profiles: {
          prod: {
            api_key: 'api-prod',
            auth_token: 'auth-prod',
            myaccount: { location: 'Delhi', project_id: '123' }
          }
        },
        default: 'prod'
      },
      env: {}
    });

    expect(result).toEqual({
      profile: 'prod',
      api_key: 'api-prod',
      auth_token: 'auth-prod',
      project_id: '123',
      location: 'Delhi'
    });
  });

  it('ignores a stale default profile when environment auth is complete for account-scoped commands', () => {
    const result = resolveAccountCredentials({
      config: {
        profiles: {},
        default: 'missing'
      },
      configPath: '/tmp/config.json',
      env: {
        E2E_API_KEY: 'api-env',
        E2E_AUTH_TOKEN: 'auth-env'
      }
    });

    expect(result).toEqual({
      api_key: 'api-env',
      auth_token: 'auth-env'
    });
  });

  it('retains optional context only when the values are non-empty and valid', () => {
    const resultWithProjectOnly = resolveAccountCredentials({
      config: {
        profiles: {
          prod: {
            api_key: 'api-prod',
            auth_token: 'auth-prod',
            myaccount: { location: '   ', project_id: '123' }
          }
        },
        default: 'prod'
      },
      env: {}
    });
    const resultWithFullContext = resolveAccountCredentials({
      config: {
        profiles: {
          prod: {
            api_key: 'api-prod',
            auth_token: 'auth-prod',
            myaccount: { location: 'Delhi', project_id: '123' }
          }
        },
        default: 'prod'
      },
      env: {}
    });

    expect(resultWithProjectOnly).toEqual({
      profile: 'prod',
      api_key: 'api-prod',
      auth_token: 'auth-prod',
      project_id: '123'
    });
    expect(resultWithFullContext).toEqual({
      profile: 'prod',
      api_key: 'api-prod',
      auth_token: 'auth-prod',
      project_id: '123',
      location: 'Delhi'
    });
  });

  it('validates optional account context when both values are present', () => {
    const invalidProject = captureCliError(() =>
      resolveAccountCredentials({
        config: {
          profiles: {
            prod: {
              api_key: 'api-prod',
              auth_token: 'auth-prod',
              myaccount: { location: 'Delhi', project_id: 'bad-id' }
            }
          },
          default: 'prod'
        },
        env: {}
      })
    );
    const invalidLocation = captureCliError(() =>
      resolveAccountCredentials({
        config: {
          profiles: {
            prod: {
              api_key: 'api-prod',
              auth_token: 'auth-prod',
              myaccount: { location: 'Atlantis', project_id: '123' }
            }
          },
          default: 'prod'
        },
        env: {}
      })
    );

    expect(invalidProject.code).toBe('INVALID_NUMERIC_ID');
    expect(invalidLocation.code).toBe('INVALID_LOCATION');
  });
});

function captureCliError(callback: () => unknown): CliError {
  try {
    callback();
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(CliError);
    return error as CliError;
  }

  throw new Error('Expected a CliError to be thrown.');
}

describe('resolveStoredTirCredentials', () => {
  it('reads the process environment even when the options carry an env flag', async () => {
    vi.stubEnv('E2E_API_KEY', 'api-env');
    vi.stubEnv('E2E_AUTH_TOKEN', 'token-env');
    try {
      // endpoint create --env KEY=value puts a list under options.env.
      const options = { env: ['KEY=value'] } as unknown as Parameters<
        typeof resolveStoredTirCredentials
      >[1];
      const credentials = await resolveStoredTirCredentials(
        {
          configPath: '/tmp/none.json',
          read: () => Promise.resolve({ profiles: {} })
        },
        options,
        'auth'
      );
      expect(credentials.api_key).toBe('api-env');
      expect(credentials.auth_token).toBe('token-env');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
