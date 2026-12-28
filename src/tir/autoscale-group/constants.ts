// Wait timeouts, poll intervals and names every autoscale-group service uses.

export const AUTOSCALE_GROUP_CREATE_WAIT_TIMEOUT = '30m';
export const AUTOSCALE_GROUP_START_WAIT_TIMEOUT = '20m';
export const AUTOSCALE_GROUP_STOP_WAIT_TIMEOUT = '5m';
export const AUTOSCALE_GROUP_DELETE_WAIT_TIMEOUT = '10m';
export const AUTOSCALE_GROUP_VPC_WAIT_TIMEOUT = '20m';

export const SLOW_INTERVAL_MS = 10_000;
export const FAST_INTERVAL_MS = 5_000;
export const NOUN = 'Auto Scaling Group';
export const PRODUCT = 'autoscale-group';
export const EDITABLE = ['running', 'stopped', 'failed'];
