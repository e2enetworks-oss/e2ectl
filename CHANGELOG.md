# Changelog

All notable changes to this project will be documented in this file.

## [0.9.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.8.0...v0.9.0) (2026-12-21)


### Features

* mark required flags in help, name every missing one, and say where each id comes from ([8f76379](https://github.com/e2enetworks-oss/e2ectl/commit/8f7637907fd44cfb01ae799283765750752f5535))
* **tir:** add Auto Scaling Group commands ([5ada2da](https://github.com/e2enetworks-oss/e2ectl/commit/5ada2da2b5958b6870c46dbacc8e81a0769f1d2e))
* **tir:** add examples to the Kubernetes create commands ([cb02b67](https://github.com/e2enetworks-oss/e2ectl/commit/cb02b674a103e9d03bff202e99d8ba218159cc57))
* **tir:** add health checks to training clusters ([68d9cd9](https://github.com/e2enetworks-oss/e2ectl/commit/68d9cd9346d0812a89bdf0cd5e55fded64006c05))
* **tir:** add project member get with current policies ([7a07527](https://github.com/e2enetworks-oss/e2ectl/commit/7a07527d64d8e8cb9d66a60290a9dcda71c24ce8))
* **tir:** add remaining TIR products (0.9.0) ([2adaca4](https://github.com/e2enetworks-oss/e2ectl/commit/2adaca4b74ec9080769404c6f5b3d05372819111))
* **tir:** add Slack bot token groups and alert group test ([5477fce](https://github.com/e2enetworks-oss/e2ectl/commit/5477fce8b8af321e4ff578826905279eae453076))
* **tir:** add Slurm configuration, partitions, logs, security groups, reserved IPs and reconfigure to training clusters ([8ca9576](https://github.com/e2enetworks-oss/e2ectl/commit/8ca9576f6f8d8893d59c923ace70fa7770b1f893))
* **tir:** add the Chennai3 location to every tir command ([ee4be61](https://github.com/e2enetworks-oss/e2ectl/commit/ee4be61c1bf3cf78d8c9425debb0ca3567d55c3f))
* **tir:** add the database and parameter-group products ([8287d07](https://github.com/e2enetworks-oss/e2ectl/commit/8287d077e5adc67bf10255edc37ca8e021531901))
* **tir:** add the firewall product skeleton ([ca604b0](https://github.com/e2enetworks-oss/e2ectl/commit/ca604b07816ef53e051b6ca64b1d494a16cbb2f1))
* **tir:** add the inference catalogue, model repositories and model endpoints ([c7fbb06](https://github.com/e2enetworks-oss/e2ectl/commit/c7fbb061b0a13eddc6044de00c3a715ccd885785))
* **tir:** add the shared masking, upstream-failure, plan and alert pieces for new products ([62f41a5](https://github.com/e2enetworks-oss/e2ectl/commit/62f41a51f0198e13a14ef7ef0c168f5716040311))
* **tir:** add the token-factory product ([9e174c7](https://github.com/e2enetworks-oss/e2ectl/commit/9e174c77f91e7067869f36e729171a12848f401d))
* **tir:** add the vector database client and service ([edaa1fa](https://github.com/e2enetworks-oss/e2ectl/commit/edaa1fa920fc45a2b896e9f9eaed71bbec308ef0))
* **tir:** add the vector database commands and output ([bf61539](https://github.com/e2enetworks-oss/e2ectl/commit/bf61539a2f37d2fc2ba203b7690e696583b4568c))
* **tir:** add the VPC IP list and container VPC IP routes to the clients ([1006134](https://github.com/e2enetworks-oss/e2ectl/commit/1006134016a95e67b00cc2f99b252fe33061f42b))
* **tir:** add tir load-balancer ([eb60052](https://github.com/e2enetworks-oss/e2ectl/commit/eb600529c1e8d4b04b67c8268c09003088654d9d))
* **tir:** add tir private-cluster list, get, plan list, create, allocation and delete ([ce7cdd2](https://github.com/e2enetworks-oss/e2ectl/commit/ce7cdd2c0cd5d9f569ae925b85e38d06344d1bae))
* **tir:** add VM snapshot commands ([6867789](https://github.com/e2enetworks-oss/e2ectl/commit/68677892264838822493d8b745f878f25ad1575d))
* **tir:** attach and detach a container's VPC IP ([54d34be](https://github.com/e2enetworks-oss/e2ectl/commit/54d34be8ee409960f915adb155a84a68db207de3))
* **tir:** attach and detach a model endpoint VPC IP ([edc95bf](https://github.com/e2enetworks-oss/e2ectl/commit/edc95bfc2052c997c4d95d199985b6f70df8d807))
* **tir:** attach and detach startup scripts on a VM ([9786b34](https://github.com/e2enetworks-oss/e2ectl/commit/9786b342d49a84e110e98b5d262290bfb016e904))
* **tir:** attach VPC IPs and alerts to training clusters ([6661e79](https://github.com/e2enetworks-oss/e2ectl/commit/6661e7981ded867629121ecdfaaadf6ec6030631))
* **tir:** create, update and delete external integrations ([05dd812](https://github.com/e2enetworks-oss/e2ectl/commit/05dd81263c3028f6a4f7cee7e12257da7c8a60e0))
* **tir:** create, update and delete projects and manage their members ([283f44d](https://github.com/e2enetworks-oss/e2ectl/commit/283f44daba714c9b804644761e57d3274768e49d))
* **tir:** launch a VM from a snapshot with vm create --snapshot-id ([a7d2ff4](https://github.com/e2enetworks-oss/e2ectl/commit/a7d2ff4b370989b520b9a5c4003ad4fc35001d3d))
* **tir:** let the plan client list firewall plans ([5a09f53](https://github.com/e2enetworks-oss/e2ectl/commit/5a09f535d1b96aa37356b87e17176a1baff4bda6))
* **tir:** list the datasets, SFS, PFS and alerts of a VM ([47a91c4](https://github.com/e2enetworks-oss/e2ectl/commit/47a91c46975c96dfd0f522f3899d81571d20572e))
* **tir:** list VPC IPs with their ids ([f5175a4](https://github.com/e2enetworks-oss/e2ectl/commit/f5175a418d52b684090caa88fee74198dd71e16a))
* **tir:** list, upload, download and delete dataset files, and empty a bucket ([7691309](https://github.com/e2enetworks-oss/e2ectl/commit/76913097858ca213894c3e04a6ebfe2ab86d2461))
* **tir:** look up VM references for load balancer backends ([e27949b](https://github.com/e2enetworks-oss/e2ectl/commit/e27949b7489502dae581c79926b92e7d1a408095))
* **tir:** manage firewalls: plans, create, power, rebuild, delete, admin sources, ports and the one-time admin password ([6ac547d](https://github.com/e2enetworks-oss/e2ectl/commit/6ac547d25a997745a18ca065626e0e4052dc76ba))
* **tir:** manage login users on training clusters ([797ac5f](https://github.com/e2enetworks-oss/e2ectl/commit/797ac5f2676c30fcf84646a2ec7d1ad91281ab48))
* **tir:** point Hugging Face deploy hints at integration create ([5b80fd7](https://github.com/e2enetworks-oss/e2ectl/commit/5b80fd78d9704d782a115c4cb70164d5afc870a1))
* **tir:** put training clusters on a TIR VPC ([00d0a38](https://github.com/e2enetworks-oss/e2ectl/commit/00d0a383bf8324864974db9004d602660336cab0))
* **tir:** read training cluster figures over the last 5 minutes ([ee02761](https://github.com/e2enetworks-oss/e2ectl/commit/ee02761c1d7dbfc4436dc312605b8d8a37dfaf8c))
* **tir:** reserve and release VPC IPs ([0d6826b](https://github.com/e2enetworks-oss/e2ectl/commit/0d6826b63e3755a4f7fa7c63b7cd6a3fe3e10d4b))
* **tir:** run and scale training clusters on a private cluster ([4d3323f](https://github.com/e2enetworks-oss/e2ectl/commit/4d3323f0108b4ccaa93674231933f090c981b5d1))
* **tir:** run containers, VMs and endpoints on a private cluster ([35c329b](https://github.com/e2enetworks-oss/e2ectl/commit/35c329b1a9accf83395fcc6a95c1af9b95d3c73d))
* **tir:** say on vm delete that the VM's snapshots are kept and billed ([bdbf6eb](https://github.com/e2enetworks-oss/e2ectl/commit/bdbf6eb9237ef71d18a1a9bd79d08c5fa899b05e))
* **tir:** scaffold the autoscale-group product ([ec9a1d9](https://github.com/e2enetworks-oss/e2ectl/commit/ec9a1d97a5824bf2203f41c086e042077674278b))
* **tir:** scaffold the VM snapshot product under tir vm ([b67452d](https://github.com/e2enetworks-oss/e2ectl/commit/b67452d77b79424d6866b2d1219d3d511b57d83f))
* **tir:** set extra_config on partition add and update ([bf32ec1](https://github.com/e2enetworks-oss/e2ectl/commit/bf32ec14c19e9c9ac4c110a83547b8942a475bad))
* **tir:** show the container egress IP and plan warnings ([31c578f](https://github.com/e2enetworks-oss/e2ectl/commit/31c578f4f92b2d0762c1fc648c138c2b4be83941))
* **tir:** show training cluster metrics and filter its logs ([3467393](https://github.com/e2enetworks-oss/e2ectl/commit/34673933a74da85c9420b5ab9cac9c50f8eb1542))
* **tir:** training cluster health checks, metrics and VPC, and safer writes ([be82ef6](https://github.com/e2enetworks-oss/e2ectl/commit/be82ef62693164b944fcbf67f5af1606fa71fd93))
* **tir:** upload and download model repository files ([89b7132](https://github.com/e2enetworks-oss/e2ectl/commit/89b71327524452010800aa3cb4942032d73fd62a))


### Fixes

* emit id null for a new ticket whose row is not found, and reword help ([f0ee733](https://github.com/e2enetworks-oss/e2ectl/commit/f0ee7337ee0272e0b15f1c3dff5fe575cad91e0b))
* exit 1 on a reply that cannot be read and say what to do after an unexpected error ([25bd080](https://github.com/e2enetworks-oss/e2ectl/commit/25bd0801867a1482c16ce52fa29275266029b681))
* **http:** mask a token key in API error previews ([88df859](https://github.com/e2enetworks-oss/e2ectl/commit/88df85915eebf4826e62d1fed896eff3939ade95))
* **http:** redact secret keys in the errors detail of a failed request ([3da6fbe](https://github.com/e2enetworks-oss/e2ectl/commit/3da6fbe5bbbfa3f5efc8f850f9624946fd463e2f))
* **http:** redact TIR integration token keys in error previews ([63f5ab7](https://github.com/e2enetworks-oss/e2ectl/commit/63f5ab7ab348f819e55aa1ec321bf27f98e36e48))
* **myaccount:** allow only the console's security-group rule fields ([23cdec1](https://github.com/e2enetworks-oss/e2ectl/commit/23cdec1df18ed73344f4e2264633b98ece28e15b))
* **myaccount:** keep the SOC or Abuse flag in every next-step hint ([024546f](https://github.com/e2enetworks-oss/e2ectl/commit/024546fb8206fad81f60d296675b2a4054e41a8c))
* **myaccount:** keep the SOC or Abuse flag in get's next-step hints ([79376ac](https://github.com/e2enetworks-oss/e2ectl/commit/79376aceacce3faf068720f0e9603ebe6b8a9ba6))
* **myaccount:** load a new ticket's detail by its row id ([fa43bb5](https://github.com/e2enetworks-oss/e2ectl/commit/fa43bb528a5b325b40682a6782504edb0ad1c5a8))
* **myaccount:** never call a reserved IP or security group create retryable once it went through ([ef91484](https://github.com/e2enetworks-oss/e2ectl/commit/ef91484342bc4581e9f22feef8c9d32adf8e6706))
* **myaccount:** point a ticket create at the list when its row id is unknown ([a223a70](https://github.com/e2enetworks-oss/e2ectl/commit/a223a70814272013535f6d1e1dc5a662050c3ce6))
* **myaccount:** read SOC and Abuse ticket timelines and threads with their marker ([91dc5dc](https://github.com/e2enetworks-oss/e2ectl/commit/91dc5dc2b25503387bbd8780fc56eaafe0137476))
* **myaccount:** remove internal support-ticket routing flags ([d13a91d](https://github.com/e2enetworks-oss/e2ectl/commit/d13a91d7c912edc28b60dc184c35a32290f1e528))
* **myaccount:** restore SOC and Abuse support tickets ([020c0ca](https://github.com/e2enetworks-oss/e2ectl/commit/020c0cada75922766afd69a419b43ed23b8dd882))
* **myaccount:** send support tickets to the department their category picks ([9d35201](https://github.com/e2enetworks-oss/e2ectl/commit/9d35201e2aedd2ced567c7a59191e78ebb06596f))
* **myaccount:** state the console's DBaaS password policy in help ([4ab74eb](https://github.com/e2enetworks-oss/e2ectl/commit/4ab74eb3175a74e3d75089c7a08ba76057855027))
* **myaccount:** use customer terms for DBaaS, security-group, volume and node help ([c0959b7](https://github.com/e2enetworks-oss/e2ectl/commit/c0959b7f8a706d6743c1ca103993790667d5936c))
* refuse a bad --wait-timeout before anything is created ([9f73f05](https://github.com/e2enetworks-oss/e2ectl/commit/9f73f054699d6d41e88bffe2b18e8147d751a3a0))
* tidy review follow-ups for the 0.8.5 fixes ([7540876](https://github.com/e2enetworks-oss/e2ectl/commit/754087646b19a18f3e1df75d3335ded01627b84b))
* **tir:** accept --wait and --force on endpoint create ([cc613c3](https://github.com/e2enetworks-oss/e2ectl/commit/cc613c375fc1bdc3e1f237f15e89e87b14ceea0d))
* **tir:** accept a padded all default partition again ([8840be1](https://github.com/e2enetworks-oss/e2ectl/commit/8840be17fd75dc222aa2b15115f7d685bbdf4aed))
* **tir:** accept a project description of any length ([35adf3f](https://github.com/e2enetworks-oss/e2ectl/commit/35adf3f886e60904166d2ad477d825783fb4ab35))
* **tir:** accept only port 8080 for a custom endpoint ([33ba1f8](https://github.com/e2enetworks-oss/e2ectl/commit/33ba1f8eb3c7701448b12836944c5688db049b4d))
* **tir:** accept the built-in all partition as a new cluster's default ([85c562e](https://github.com/e2enetworks-oss/e2ectl/commit/85c562e38f77df3e739d576ecdfa6a3e75dba647))
* **tir:** allow 512 endpoint workers on a private cluster ([71469f0](https://github.com/e2enetworks-oss/e2ectl/commit/71469f078b16ad64f97c65551286301b2e2252c5))
* **tir:** allow L4 load-balancer metrics and refuse HTTP ones ([c2cece0](https://github.com/e2enetworks-oss/e2ectl/commit/c2cece00f35711aa5384bf3edc422717b5e8658c))
* **tir:** ask about the nodes a vector database resize adds ([5c9aa57](https://github.com/e2enetworks-oss/e2ectl/commit/5c9aa572777fc49841514ddae45f82b2e552d6b4))
* **tir:** ask before vm stop erases local NVMe storage ([032d1f1](https://github.com/e2enetworks-oss/e2ectl/commit/032d1f14608d159e2a23644784885afdb5ec1e13))
* **tir:** ask with the hourly rate before adding a database replica ([f41da6d](https://github.com/e2enetworks-oss/e2ectl/commit/f41da6de71a8d69ca109ab26eb189b20710d437e))
* **tir:** ask with the price before a change that raises the hourly cost ([d4ef653](https://github.com/e2enetworks-oss/e2ectl/commit/d4ef653084f1851cb5b3fd00f8c3083546ec5db3))
* **tir:** blame Slurm when it gives no node names ([6c838df](https://github.com/e2enetworks-oss/e2ectl/commit/6c838df3b1db907c2531cb6c1cb523f7a580eb69))
* **tir:** cap external integration names at the console's 30 characters ([e956de3](https://github.com/e2enetworks-oss/e2ectl/commit/e956de3a59e0034ac5b232a87d8fc2a49d40aa65))
* **tir:** check a custom autoscale metric against the framework's list ([ec79f02](https://github.com/e2enetworks-oss/e2ectl/commit/ec79f0219c4c7aa47d4803f481ac9c820ecc925a))
* **tir:** check a renamed endpoint with the create name rule ([179bcda](https://github.com/e2enetworks-oss/e2ectl/commit/179bcdaa46dad36fe56a8b079f84c255281477db))
* **tir:** check async queue routes with the console's rule ([c0d1ff5](https://github.com/e2enetworks-oss/e2ectl/commit/c0d1ff59e1b46f610955ddcd763db709c39b733b))
* **tir:** check container and VM flags before any read and keep a written change reported ([74f32be](https://github.com/e2enetworks-oss/e2ectl/commit/74f32be9dc012212ec112f6a10cc18bb9af3e680))
* **tir:** check load balancer members on the port they use ([a81fb1a](https://github.com/e2enetworks-oss/e2ectl/commit/a81fb1ab420196591f3b23167509cf389a33eb40))
* **tir:** check queue routes without exponential backtracking ([3e136d3](https://github.com/e2enetworks-oss/e2ectl/commit/3e136d3fefa679d13de568435a2541f03ee11668))
* **tir:** check schedules, files and ids before a change, and keep a finished change reported ([33fe177](https://github.com/e2enetworks-oss/e2ectl/commit/33fe177a97e504c67ff4041b8576dec023126086))
* **tir:** check the group type before reading a Slack bot token on update ([cd9db8f](https://github.com/e2enetworks-oss/e2ectl/commit/cd9db8f6dff9d4da383be2d18850ad34e21fdb1e))
* **tir:** check VPC IPs before attaching and correct help and guides ([f7755f9](https://github.com/e2enetworks-oss/e2ectl/commit/f7755f9faa2a9dbd78947bb00cb57193d8bc62a3))
* **tir:** clearer results for kept IPs, node pool scaling, terminate and startup scripts ([6e42ec0](https://github.com/e2enetworks-oss/e2ectl/commit/6e42ec0e44dcce9a678a1ed3b5987496a038bb98))
* **tir:** close the container rename review findings ([f9de692](https://github.com/e2enetworks-oss/e2ectl/commit/f9de692e051cd74e6a18e268f65f2f7cf459a0a8))
* **tir:** close the shared step review findings ([65275f3](https://github.com/e2enetworks-oss/e2ectl/commit/65275f3c4d5ae991e46876bfe33996c03e72c0b1))
* **tir:** confirm dataset delete and empty, firewall delete and private cluster delete by typing the name ([cdc3dae](https://github.com/e2enetworks-oss/e2ectl/commit/cdc3daec6abfa00335b253f7358c412878c8cad7))
* **tir:** confirm deletes by typing the name, as the console does ([94880fc](https://github.com/e2enetworks-oss/e2ectl/commit/94880fc7385fc7422cc61373139115e58f25c717))
* **tir:** confirm project delete and member remove by typing the name ([950907e](https://github.com/e2enetworks-oss/e2ectl/commit/950907e0765b53e558b8c171c6e3c9fed57da295))
* **tir:** confirm registry tag and repository deletes by typing the name ([51ee915](https://github.com/e2enetworks-oss/e2ectl/commit/51ee91504ea40c707070f43f7b915a035a092883))
* **tir:** confirm that the provider accepted an external integration token ([21da936](https://github.com/e2enetworks-oss/e2ectl/commit/21da9366db76220f9894d6b2f449edad2577121d))
* **tir:** confirm the remaining deletes by typing the name, as the console does ([c9a75ad](https://github.com/e2enetworks-oss/e2ectl/commit/c9a75ad94da4b1706cca1396de793eb879d15e35))
* **tir:** confirm training cluster terminate and partition delete by typing the name ([d48d4ce](https://github.com/e2enetworks-oss/e2ectl/commit/d48d4cea53dbc0abd1abcafc4051f5ef5d1a97e0))
* **tir:** correct database, endpoint, registry, dataset, SSH key and node pool edge cases ([6a6d524](https://github.com/e2enetworks-oss/e2ectl/commit/6a6d5245163a18140e291e61d4552e0874f3ec4f))
* **tir:** correct four training cluster messages ([6d2aab7](https://github.com/e2enetworks-oss/e2ectl/commit/6d2aab7a5b41372a3b02f76551c3dce39e0586c5))
* **tir:** correct the article and wording in group help lines ([4d66485](https://github.com/e2enetworks-oss/e2ectl/commit/4d6648594d8391c7ca930c8f9d8edc565db30deb))
* **tir:** count only new security groups against the attach limit ([f071042](https://github.com/e2enetworks-oss/e2ectl/commit/f071042221bc9e478e236b817d9c8e771336e120))
* **tir:** cover training cluster reserve and partial script detach ([1f63be6](https://github.com/e2enetworks-oss/e2ectl/commit/1f63be6ae2135e678ce1e34a7ca0ba9a3bc92ce2))
* **tir:** default an IndiaAI commitment as the console does ([47e2533](https://github.com/e2enetworks-oss/e2ectl/commit/47e2533c1a397e8a7b1ca8c3a426078c077a658d))
* **tir:** describe the plan-based end-of-term default for private clusters ([56f08e2](https://github.com/e2enetworks-oss/e2ectl/commit/56f08e2e617d82d1c90e0d5f0e278b3b2a9d1279))
* **tir:** describe who joins a new project and which roles you can give ([c2aede4](https://github.com/e2enetworks-oss/e2ectl/commit/c2aede4b9c75f32e3aebb4a863a20bc251ee298b))
* **tir:** do not say an IP was kept when a VM is already being deleted ([0b5edad](https://github.com/e2enetworks-oss/e2ectl/commit/0b5edadd180bc71ebcbe0d2bc9777b84640cfec5))
* **tir:** drop --no-health-check from load balancer backend groups ([a5bafdb](https://github.com/e2enetworks-oss/e2ectl/commit/a5bafdb9fd2d05de57c0746d1480c6016840e013))
* **tir:** drop --subnet-id from database create, which the API ignores ([9d60ac1](https://github.com/e2enetworks-oss/e2ectl/commit/9d60ac18600fd68da7d3efcbd667d129782b7e03))
* **tir:** drop L4-only load-balancer metrics the console does not offer ([2211a05](https://github.com/e2enetworks-oss/e2ectl/commit/2211a053bcfd9d62e2aefdbcc7ae2695a57e3541))
* **tir:** drop the non-existent nemo endpoint framework ([9d06ef2](https://github.com/e2enetworks-oss/e2ectl/commit/9d06ef29a94dbfe2cb60e823fec54549b387cdd4))
* **tir:** drop the object-storage restore wording and tier from vm snapshots ([36a980a](https://github.com/e2enetworks-oss/e2ectl/commit/36a980a2f78b2caada3e307b3193ddb62569e0ea))
* **tir:** emit enabled false when disabling the snapshot schedule ([6b378de](https://github.com/e2enetworks-oss/e2ectl/commit/6b378de048fb039afe1540d83076f055bd7305c7))
* **tir:** explain a missing SSH key on autoscale-group create ([f2db6a6](https://github.com/e2enetworks-oss/e2ectl/commit/f2db6a6b236781ea35062170ba861816b57ba36f))
* **tir:** explain a token create that E2E could not finish ([8a3790e](https://github.com/e2enetworks-oss/e2ectl/commit/8a3790e30c06d04dff7a0e029aee2a40b90439c3))
* **tir:** explain a VPC refusal for a project that is not ready and cover uncertain writes ([272c08f](https://github.com/e2enetworks-oss/e2ectl/commit/272c08f51515ef4a5443ddfd76bda292021f10ba))
* **tir:** explain when a saved image is still in use on delete ([660a546](https://github.com/e2enetworks-oss/e2ectl/commit/660a5468c66354d05fb2e59c66da1346003a4efc))
* **tir:** fail a database delete --wait when the teardown ends Failed ([7eb1743](https://github.com/e2enetworks-oss/e2ectl/commit/7eb17430953bab2d13234c6b83a7b3a22711d171))
* **tir:** give a clear error when a container SSH key update fails ([169f1c7](https://github.com/e2enetworks-oss/e2ectl/commit/169f1c7d6d08be9c9066d7d21f92ee55f5681b6f))
* **tir:** hide database roles that cannot log in and tidy shipped wording ([d90981a](https://github.com/e2enetworks-oss/e2ectl/commit/d90981a44090b8887eda5eeacf982234e1c6deaa))
* **tir:** keep a database create with an unknown result uncertain ([03f45f7](https://github.com/e2enetworks-oss/e2ectl/commit/03f45f77bb402e4c7a585e6f9f1a7059964027a9))
* **tir:** keep a disabled load balancer health check off and offer --no-health-check ([c6620f1](https://github.com/e2enetworks-oss/e2ectl/commit/c6620f14c67b98b825b771fcb598ec5744ba612e))
* **tir:** keep a download inside its folder on Windows ([805f05b](https://github.com/e2enetworks-oss/e2ectl/commit/805f05b3f8b4e037d948ff9c5ef1c2d681588af2))
* **tir:** keep auth guidance on a model-library 401 ([d4629bf](https://github.com/e2enetworks-oss/e2ectl/commit/d4629bffc71bf1388a75b1e8842f92969ebeb9ee))
* **tir:** keep done ids when an endpoint detach fails part way ([b259e66](https://github.com/e2enetworks-oss/e2ectl/commit/b259e6694b7e00cecd6debeb26711dd1f39eeba9))
* **tir:** keep done_ids off a refused Auto Scaling Group write ([a0803b8](https://github.com/e2enetworks-oss/e2ectl/commit/a0803b89dcf064d13de95ba92565328e804a68e8))
* **tir:** keep endpoint async settings that are not passed ([9c1f271](https://github.com/e2enetworks-oss/e2ectl/commit/9c1f271023e18e2aef8fed93364d1d7751958b86))
* **tir:** keep endpoint variables that are not named and ask before delete at term end ([1157aad](https://github.com/e2enetworks-oss/e2ectl/commit/1157aad29eb8eed9ab37ed4724db89898c7970dd))
* **tir:** keep every write with an unknown result uncertain and share one public-text filter ([c7a321d](https://github.com/e2enetworks-oss/e2ectl/commit/c7a321d6ff9e187226941273c19dbb2681599c9e))
* **tir:** keep internal names out of autoscale and container alert output ([4da5580](https://github.com/e2enetworks-oss/e2ectl/commit/4da558014f51298fb891de9e45a6c307f2ec73c7))
* **tir:** keep the API error of a refused token delete ([225908b](https://github.com/e2enetworks-oss/e2ectl/commit/225908bf5eefbf6418c3926040763a7c20957a1e))
* **tir:** keep the ids of a partly launched VM batch when a row fails with field errors ([62df049](https://github.com/e2enetworks-oss/e2ectl/commit/62df0493fff0c50fbadaea6966dd0cdf64c4de1f))
* **tir:** keep the inference output on the shared contract ([d1162fb](https://github.com/e2enetworks-oss/e2ectl/commit/d1162fbfa239dd220e097fcf1d85065daee85281))
* **tir:** keep the scaling metric across an autoscale-group mode switch ([8c909c8](https://github.com/e2enetworks-oss/e2ectl/commit/8c909c83308263e3dfae9179340e1b74a8a85380))
* **tir:** keep waiting through a transient endpoint error ([2199e3a](https://github.com/e2enetworks-oss/e2ectl/commit/2199e3a4aa360d8164720db73561cc4eccef1a0b))
* **tir:** label a committed endpoint price as the term price ([bef69d6](https://github.com/e2enetworks-oss/e2ectl/commit/bef69d677ec2b4e3208ae66b6f4f7be651b205ae))
* **tir:** label a container's free disk size as free, not included ([56dd431](https://github.com/e2enetworks-oss/e2ectl/commit/56dd43183ff436dc3498032a542dba19f8d16982))
* **tir:** leave a 404 on model list unexplained rather than naming no repository ([9a55b7b](https://github.com/e2enetworks-oss/e2ectl/commit/9a55b7b18363b91b5f50de6fd97c50040e217291))
* **tir:** list database logins from the wrapped users reply ([2645f98](https://github.com/e2enetworks-oss/e2ectl/commit/2645f980aa2c8da326cad7e47491d4cd05e132c6))
* **tir:** list endpoint request-log files by name ([c4b3adb](https://github.com/e2enetworks-oss/e2ectl/commit/c4b3adb6974ff558e99660acb14b845ce7c885d0))
* **tir:** look again before calling a file delete failed ([492fb4d](https://github.com/e2enetworks-oss/e2ectl/commit/492fb4d48ab1ef2bb226771b6146d4f143940059))
* **tir:** look up an object by its exact key and never truncate a listing ([192586d](https://github.com/e2enetworks-oss/e2ectl/commit/192586d93b406d27ea90061d412f9c1cc34f3d39))
* **tir:** make container security-group attach idempotent ([3ef612b](https://github.com/e2enetworks-oss/e2ectl/commit/3ef612b00fd034be7b8f52d558d5bef833c80eb7))
* **tir:** make the database not-running error state-safe ([ca3bb2d](https://github.com/e2enetworks-oss/e2ectl/commit/ca3bb2d5cc84823e7a55e5019866a957c3a5a7f7))
* **tir:** make the next steps after a failed keep and a disk mount precise ([b81772d](https://github.com/e2enetworks-oss/e2ectl/commit/b81772d042151e4e1d22d3a99077661af23d4b19))
* **tir:** mark every required flag and name the endpoint VPC IP flag --vpc-ip-id ([427928e](https://github.com/e2enetworks-oss/e2ectl/commit/427928e29490be9e9df2c419ea4cdc22702b194c))
* **tir:** mask a Slack webhook URL or bot token in alert group errors ([6372741](https://github.com/e2enetworks-oss/e2ectl/commit/63727414f895a460b36054a088a2ce98454bab6a))
* **tir:** mask the token in an external integration error's API errors ([1163e6b](https://github.com/e2enetworks-oss/e2ectl/commit/1163e6bddee6de47c77760307953a738429008c8))
* **tir:** match the console on VM IP detach, security groups, resize cost and delete at term end ([3145368](https://github.com/e2enetworks-oss/e2ectl/commit/3145368e2f585afeca32e32f6c3c94284482d96e))
* **tir:** match the GPU source refusal without the old product word ([946773b](https://github.com/e2enetworks-oss/e2ectl/commit/946773bc5f5ed7f93258d2f5b3f02b7f7927ccb6))
* **tir:** name an attached VPC IP when deleting an endpoint ([b508953](https://github.com/e2enetworks-oss/e2ectl/commit/b50895339effc73a0810c1be5807fea0a90e2b5d))
* **tir:** name id arguments in camelCase in load balancer usage and hints ([fc25ea1](https://github.com/e2enetworks-oss/e2ectl/commit/fc25ea1fc5e529c134c91f11e0f81a276b2c0dc6))
* **tir:** name the auth token in the endpoint sample request ([603bb00](https://github.com/e2enetworks-oss/e2ectl/commit/603bb0043e83c795e9f19ed25b5ee25b71e29ad5))
* **tir:** name the backend group in autoscale-group load-balancer list ([cca3c2f](https://github.com/e2enetworks-oss/e2ectl/commit/cca3c2fba17212127ca02d5fb784e925955a9cea))
* **tir:** name the charge of keeping an IP on delete, and correct two reserved IP hints ([aa71910](https://github.com/e2enetworks-oss/e2ectl/commit/aa7191060733ccd1e5d188c28794e3c90b640ca2))
* **tir:** name the missing model repository when a file delete answers 404 ([8a903ba](https://github.com/e2enetworks-oss/e2ectl/commit/8a903ba8b7a47fef5f39d6b776195d6d11f63aa3))
* **tir:** name the served model in the endpoint sample request ([d0bbf2f](https://github.com/e2enetworks-oss/e2ectl/commit/d0bbf2fcc0fa53b8bf3f3dba584852bdc771d48f))
* **tir:** name the source snapshot when a from-VM create saves no schedule ([fc7e75c](https://github.com/e2enetworks-oss/e2ectl/commit/fc7e75c7fb57153ee93c4ff104eb4c274ed86a84))
* **tir:** name the VPC in done_ids when a VPC change may have run ([b00ef56](https://github.com/e2enetworks-oss/e2ectl/commit/b00ef564ddc6cae173c1a7b389a27d0a5f8e190c))
* **tir:** name VM snapshot JSON actions snapshot-* ([be8aefc](https://github.com/e2enetworks-oss/e2ectl/commit/be8aefc7e629b6efb486749586c90891df098714))
* **tir:** never echo an endpoint env value in a parse error ([4186475](https://github.com/e2enetworks-oss/e2ectl/commit/4186475fec3c470bcf44dcd9da54f5493dcc4519))
* **tir:** never output an autoscale group VM's internal pod IP ([76afda2](https://github.com/e2enetworks-oss/e2ectl/commit/76afda22f6d49a29947c36bc31b167b9c80dedb4))
* **tir:** offer only the console's async queue and metric choices ([f66bd86](https://github.com/e2enetworks-oss/e2ectl/commit/f66bd8688e28fc404ee75eb27350242490d3274c))
* **tir:** point a VM snapshot 404 at the project and location ([8890c59](https://github.com/e2enetworks-oss/e2ectl/commit/8890c595b2797ab3136e6b4d247b1b063d4987ae))
* **tir:** point an Owner, Admin or Team Lead already in a project at IAM ([f2522b6](https://github.com/e2enetworks-oss/e2ectl/commit/f2522b6d19f156cc980a913c9ec64a58699a00f6))
* **tir:** point database metric list at metric get for series ([e3e4921](https://github.com/e2enetworks-oss/e2ectl/commit/e3e4921dc8756d7a32569b835a0e9a7a0a7d2fe8))
* **tir:** point the vm snapshot rename at its update command ([9ed1dd7](https://github.com/e2enetworks-oss/e2ectl/commit/9ed1dd7712add5da1b10562a9e841bd5ef52256b))
* **tir:** print a Token Factory price unit once ([0662b3b](https://github.com/e2enetworks-oss/e2ectl/commit/0662b3b2783bdfa6f8f7955546111804cb7077e8))
* **tir:** print console labels for vector database cluster and integration types ([3a578e4](https://github.com/e2enetworks-oss/e2ectl/commit/3a578e4e816ea45fce5d46f2c90c882fa10d5e37))
* **tir:** print load balancer logs instead of the upstream status ([caef6c4](https://github.com/e2enetworks-oss/e2ectl/commit/caef6c4205ace6984a8c907da35840f91c7246a6))
* **tir:** print VPC IP connection status in lower case for endpoints ([42eccb2](https://github.com/e2enetworks-oss/e2ectl/commit/42eccb22b76687d9bb60b4c4b9841149077daf3a))
* **tir:** put the endpoint sample request in get --json ([d2ab5d9](https://github.com/e2enetworks-oss/e2ectl/commit/d2ab5d95804b298fb9339b996bb0850c649f11f4))
* **tir:** put the hourly create rate in the endpoint create warnings ([3dc21fc](https://github.com/e2enetworks-oss/e2ectl/commit/3dc21fcf2f2dc4efc2fd796b518e1aacac8a3e2d))
* **tir:** re-encode endpoint probe commands on update ([10ceb31](https://github.com/e2enetworks-oss/e2ectl/commit/10ceb31586c0214ea2b5ec5b1e937059cf309513))
* **tir:** read a missing status as unknown and drop an unused filter term ([7b0baee](https://github.com/e2enetworks-oss/e2ectl/commit/7b0baeebc4fc3f11344b1d2e74dab02010c82e66))
* **tir:** read an empty load balancer log reply as no lines ([a9163d7](https://github.com/e2enetworks-oss/e2ectl/commit/a9163d7c3a6da273f808c652fd3e850188ef8cb2))
* **tir:** read endpoint worker logs grouped by container ([8b1165f](https://github.com/e2enetworks-oss/e2ectl/commit/8b1165f9f8601cc69f0fd6635d1f761c9e8bf848))
* **tir:** read private cluster replies and credit refusals correctly ([73200af](https://github.com/e2enetworks-oss/e2ectl/commit/73200af254381d1bd6364f591b72916188a525e8))
* **tir:** read the cluster and ask for its name before a kubernetes delete ([b4b9ea1](https://github.com/e2enetworks-oss/e2ectl/commit/b4b9ea17b0d81ae132a559c4fe90bc5cdb4d0abe))
* **tir:** read the endpoint monitoring series and summary cards ([3f5d228](https://github.com/e2enetworks-oss/e2ectl/commit/3f5d228b14e1b3ce7b8e7be99f3519686c2956c5))
* **tir:** read the endpoint plan, series and worker counts the API returns ([e90c4d8](https://github.com/e2enetworks-oss/e2ectl/commit/e90c4d8b705dc7cbfa74697989f9d54c8ac880a3))
* **tir:** read the endpoint worker status phase and node name ([4a4a16c](https://github.com/e2enetworks-oss/e2ectl/commit/4a4a16c131a8e0c7122a80f970cdc1c59f0afbd5))
* **tir:** read the modified time E2E sends for model repository files ([b07472e](https://github.com/e2enetworks-oss/e2ectl/commit/b07472e7116a40672f85819f3db51ec856066483))
* **tir:** read the number fields a real training cluster reply carries ([517e2cf](https://github.com/e2enetworks-oss/e2ectl/commit/517e2cfcf225b762a03edcc6d8f3196318366df8))
* **tir:** refuse --wait-timeout without --wait ([eef02ae](https://github.com/e2enetworks-oss/e2ectl/commit/eef02ae753fccf8a0e7baceea38c6a1089e6843b))
* **tir:** refuse a ? in an autoscale schedule, which the API cannot read ([4322a09](https://github.com/e2enetworks-oss/e2ectl/commit/4322a096d3d0aef2f4331ec444ae07beb8e7f1e1))
* **tir:** refuse a committed upgrade of a stopped endpoint before asking ([0cf243c](https://github.com/e2enetworks-oss/e2ectl/commit/0cf243cc921ad0c78dccffde56add00a39238c42))
* **tir:** refuse a container alert on a VM, and fix live test findings ([1584989](https://github.com/e2enetworks-oss/e2ectl/commit/1584989e8bfb1ccb748bbbfb152de087fa21dab8))
* **tir:** refuse a default_partition when creating a training cluster ([3e6b5b0](https://github.com/e2enetworks-oss/e2ectl/commit/3e6b5b0ee35fc65af7f84650ed41b7b20e0d14bf))
* **tir:** refuse a model listing past the page cap instead of truncating it ([1064e59](https://github.com/e2enetworks-oss/e2ectl/commit/1064e59f6e14013835304b216e18672c248e9751))
* **tir:** refuse a private or training cluster plan whose price is unavailable ([24de150](https://github.com/e2enetworks-oss/e2ectl/commit/24de150e54fc7aea803ff91bd8ad07bb69f47355))
* **tir:** refuse a rename together with a custom container change ([8f2f7d5](https://github.com/e2enetworks-oss/e2ectl/commit/8f2f7d58c949e67284fffa9c7b4e575f5a02f3f9))
* **tir:** refuse a retention-only change on a schedule that is off ([f0d4eb9](https://github.com/e2enetworks-oss/e2ectl/commit/f0d4eb9cf32c4db013af29a3440b57fb180df900))
* **tir:** refuse alert detach on a load balancer that is read-only ([c750322](https://github.com/e2enetworks-oss/e2ectl/commit/c750322d371fdc9d39df97810ac1d4e4bb315a24))
* **tir:** refuse an autoscale timing past its limit ([ebad51e](https://github.com/e2enetworks-oss/e2ectl/commit/ebad51ef0d457b476ef089808d8d7cb23647682a))
* **tir:** refuse an endpoint --model-id that is not in the project ([3ab4584](https://github.com/e2enetworks-oss/e2ectl/commit/3ab4584f05e3fcbe74ec7f137343e0a351751ec6))
* **tir:** refuse database snapshot crons that run more than once an hour ([62b7738](https://github.com/e2enetworks-oss/e2ectl/commit/62b773802959d0a44c81ee522f0f9a23bedbdec9))
* **tir:** refuse deleting a Kubernetes control-plane node pool ([27919e7](https://github.com/e2enetworks-oss/e2ectl/commit/27919e7e81fad4bacc6226a7a306a055ec0b8145))
* **tir:** refuse detaching startup scripts that are not attached ([19af496](https://github.com/e2enetworks-oss/e2ectl/commit/19af49656b37b27434406fed2021c0f9f8c0ffe8))
* **tir:** reject an allowlist CIDR with an empty or non-numeric prefix ([b4a04ec](https://github.com/e2enetworks-oss/e2ectl/commit/b4a04ecef83de050f5e8bec355c96fd856535a7e))
* **tir:** relaunch a stuck creating autoscale group ([2ccacbd](https://github.com/e2enetworks-oss/e2ectl/commit/2ccacbd4540a7e56b6dffd8e83e7f22ecda55517))
* **tir:** rename download and load-balancer match flags ([bb9070f](https://github.com/e2enetworks-oss/e2ectl/commit/bb9070f96b3b69369ff75607e83654cdd04389a0))
* **tir:** report a declined database vpc or parameter group change as cancelled ([2b1109e](https://github.com/e2enetworks-oss/e2ectl/commit/2b1109e1e976e9dd476fe7f4acf25c09e596743b))
* **tir:** report a declined endpoint or database question as cancelled ([c1d841c](https://github.com/e2enetworks-oss/e2ectl/commit/c1d841c783faa2394b30ada180d6722a6c122207))
* **tir:** report a failed database alert attach or detach as failed, not stopped ([9094ed9](https://github.com/e2enetworks-oss/e2ectl/commit/9094ed98fd79deaf1c72c2d24168794e35200a37))
* **tir:** report a failed endpoint update after save as an uncertain write ([a5445a9](https://github.com/e2enetworks-oss/e2ectl/commit/a5445a9b5574c402a75008e602d09301be578d1a))
* **tir:** report a missing VPC or subnet on database vpc attach as invalid ([9f3b62e](https://github.com/e2enetworks-oss/e2ectl/commit/9f3b62eb89cf271c9714c5963bb20ae4be1bd7cc))
* **tir:** report a no-op Slurm edit as unchanged on stdout ([017187b](https://github.com/e2enetworks-oss/e2ectl/commit/017187b1dfe52ce40da4b17ff9e5bd84428247ca))
* **tir:** report endpoint autoscale and async write failures without done ids ([2acfdaf](https://github.com/e2enetworks-oss/e2ectl/commit/2acfdaf293e10f9ebe38f1a48bbb648e8078ca0f))
* **tir:** resend the endpoint's args, commands and model path on update ([1950ac0](https://github.com/e2enetworks-oss/e2ectl/commit/1950ac006cee5d8fbd8f724c756668d0129b6c33))
* **tir:** resize a database through the update route the console uses ([021703c](https://github.com/e2enetworks-oss/e2ectl/commit/021703cae9674f4acb53e243c1dc2a3409823b51))
* **tir:** resolve the TIR project before asking for an integration token ([7f193a7](https://github.com/e2enetworks-oss/e2ectl/commit/7f193a7d29b18f514b99d77cb955f4b09bffa582))
* **tir:** say a committed resource is deleted at term end and keep customer names in errors ([59c002a](https://github.com/e2enetworks-oss/e2ectl/commit/59c002ab785c175ff4a68c11f008823c2ed5caf9))
* **tir:** say a parameter group list covers your groups in this location ([cacf026](https://github.com/e2enetworks-oss/e2ectl/commit/cacf026bbaaea8f959de9ea90e17d081b940fa2d))
* **tir:** say a Slurm configuration was restored only when TIR reports it ([3d5bc9a](https://github.com/e2enetworks-oss/e2ectl/commit/3d5bc9a8ee61b8958937da796fe303e8ed41d630))
* **tir:** say a VPC IP needs a VPC of the project owner ([1d966d6](https://github.com/e2enetworks-oss/e2ectl/commit/1d966d63be38ea0ae6b469fac9b3d9b1d96ed57e))
* **tir:** say dataset object delete removes one file ([df0bd6b](https://github.com/e2enetworks-oss/e2ectl/commit/df0bd6bc2c810674b293d2a5977dec27281a2b79))
* **tir:** say how many images the registry tag list leaves out ([e37d0cb](https://github.com/e2enetworks-oss/e2ectl/commit/e37d0cb94aae0a480e6881cd7cd16ebaa1fb4a23))
* **tir:** say how to see the env values endpoint get hides ([030f4e7](https://github.com/e2enetworks-oss/e2ectl/commit/030f4e7725fdb556386dce85023bcc7e289b0448))
* **tir:** say nothing changed when E2E refuses a disk or node change ([1c979fb](https://github.com/e2enetworks-oss/e2ectl/commit/1c979fbbf4bde880b62f90b7f27daa80c8ed6c6a))
* **tir:** say when a failed delete can leave the kept IP billed ([fa86a0d](https://github.com/e2enetworks-oss/e2ectl/commit/fa86a0d0745323f388afd6553f9b4399506f6ce9))
* **tir:** say when a lost reply may have used up the firewall admin password ([e5baf0e](https://github.com/e2enetworks-oss/e2ectl/commit/e5baf0e84c2fd29d2a3e2de0931c633e2f8c7b5a))
* **tir:** send async queues as route objects ([428f67b](https://github.com/e2enetworks-oss/e2ectl/commit/428f67b267c7e6516c6cfbca9c597c8452248f60))
* **tir:** send database edits as the console does, without an action ([12b3680](https://github.com/e2enetworks-oss/e2ectl/commit/12b3680a852836103bc0a8016f1ba5df64ec155a))
* **tir:** send empty args and commands on every endpoint create ([637d9c2](https://github.com/e2enetworks-oss/e2ectl/commit/637d9c28eeb725db469b3c17f5b8d0d0bc95b655))
* **tir:** send endpoint engine args by field name with typed values ([8e1916e](https://github.com/e2enetworks-oss/e2ectl/commit/8e1916ef487704dadba77cca26f25457e2ab5a62))
* **tir:** send the chosen plan when creating a vector database ([cdaaacc](https://github.com/e2enetworks-oss/e2ectl/commit/cdaaacc3aaea264ed1b6783493643f279148253f))
* **tir:** send the committed plan on an hourly to committed upgrade ([d1125e8](https://github.com/e2enetworks-oss/e2ectl/commit/d1125e8da58b998182f1792f9e1673167e8432f1))
* **tir:** send the next plan the new end-of-term policy needs ([dae169a](https://github.com/e2enetworks-oss/e2ectl/commit/dae169a75e7ce2f743e54c494059f8de35a5b663))
* **tir:** send what E2E needs to start a vLLM endpoint ([e4dcc67](https://github.com/e2enetworks-oss/e2ectl/commit/e4dcc67564a8dccfb4c88486674b705d4df0b3db))
* **tir:** serve custom endpoints on HTTP 8080 without a --port flag ([2b0c563](https://github.com/e2enetworks-oss/e2ectl/commit/2b0c563123eda8df98a369af0b7bb8bb98e5a59f))
* **tir:** show a worker's status, message and events in replica get ([970affa](https://github.com/e2enetworks-oss/e2ectl/commit/970affa5c53d5daff54f4cc1a9bbb280d302688d))
* **tir:** show bytes, not NaN%, while moving an empty file ([59baf37](https://github.com/e2enetworks-oss/e2ectl/commit/59baf3724f4e3ed74d96adf13dd2333e58ce601f))
* **tir:** show each framework version's release in framework list ([e314694](https://github.com/e2enetworks-oss/e2ectl/commit/e31469498c9459c50f4d2557ef32a329655fd40c))
* **tir:** show free nodes in the private-cluster plan table ([5bdd13e](https://github.com/e2enetworks-oss/e2ectl/commit/5bdd13ee999e259233fc49ec00ff7a538f24b872))
* **tir:** show IndiaAI as the series of private-cluster IndiaAI plans ([b320d9b](https://github.com/e2enetworks-oss/e2ectl/commit/b320d9bc2aab02775d75b481c436ebf507840299))
* **tir:** show IndiaAI in the Series column of plan tables ([4030c45](https://github.com/e2enetworks-oss/e2ectl/commit/4030c45ad7debe4d867d6b056b30d1df80b2502c))
* **tir:** show L4 load-balancer bandwidth capacity ([45e7249](https://github.com/e2enetworks-oss/e2ectl/commit/45e7249ce246e8df16d0cdce5f5e827954ab8443))
* **tir:** show no public URL for an internal-service endpoint ([2b67d31](https://github.com/e2enetworks-oss/e2ectl/commit/2b67d31dd86ba976fa182137d82b49c632710dca))
* **tir:** show only the VPC IP as an autoscale group VM's private IP ([e6f440b](https://github.com/e2enetworks-oss/e2ectl/commit/e6f440be81cd765536e0bd084a1a93312f73d135))
* **tir:** show the node column in endpoint replica list only when E2E names one ([209405d](https://github.com/e2enetworks-oss/e2ectl/commit/209405df74ba26bc666377bc5cafa90800a4e470))
* **tir:** show the node's private IP in autoscale-group get ([236add0](https://github.com/e2enetworks-oss/e2ectl/commit/236add0416f4a2cf2a9e7f69686c2c84007e74fc))
* **tir:** show the price on container and VM upgrades, and fix review findings ([99824d1](https://github.com/e2enetworks-oss/e2ectl/commit/99824d1182160504ba7b7b33419c6e39a00efc87))
* **tir:** show the right VM IP columns in autoscale-group get ([f03c38a](https://github.com/e2enetworks-oss/e2ectl/commit/f03c38afb9aedda323cfe0c64d3cee6b1aea24f4))
* **tir:** show the slug and model facts in model-library list ([36f3f07](https://github.com/e2enetworks-oss/e2ectl/commit/36f3f0783dd7811fbb5489e0eb602344dcb18cf4))
* **tir:** show the VPC IP as an autoscale group VM's private IP again ([d0ab8cd](https://github.com/e2enetworks-oss/e2ectl/commit/d0ab8cd8344584bf30dfb7ba0630b246cdcebd9a))
* **tir:** show total GPUs in the endpoint list ([fef99f3](https://github.com/e2enetworks-oss/e2ectl/commit/fef99f387988db2929996f7daec40e1ddcc5fea7))
* **tir:** spell the --disk value &lt;GB&gt; on every TIR command ([f1e1c25](https://github.com/e2enetworks-oss/e2ectl/commit/f1e1c256bc20fdb1e0128ac99ff243ac94a74cf1))
* **tir:** spot internal names by their shape, not by a list ([5d83101](https://github.com/e2enetworks-oss/e2ectl/commit/5d83101ad7a5a9e333d086c79548007198e435d2))
* **tir:** state the rate and check the plan before a database create ([59dfdd5](https://github.com/e2enetworks-oss/e2ectl/commit/59dfdd5207daefd246c5cf22fe6408d915a2d527))
* **tir:** stop vm snapshot restore claiming the VM is running ([8697d0a](https://github.com/e2enetworks-oss/e2ectl/commit/8697d0aaa0bc4dd47d4dca63cc5ffb5d9493cb75))
* **tir:** suggest only upgrade flags for a committed plan id ([5eaa16e](https://github.com/e2enetworks-oss/e2ectl/commit/5eaa16e659e0eb6836566b298ca3896326bde421))
* **tir:** take decimal, negative and quoted parameter values as the console does ([bf4793e](https://github.com/e2enetworks-oss/e2ectl/commit/bf4793e0d49b309820b5e9e30f863b860f42db56))
* **tir:** take only 0.0.0.0/0 as a database allowlist entry for anyone ([1ebd0d5](https://github.com/e2enetworks-oss/e2ectl/commit/1ebd0d5133d1aed2b320e0f29b042d9c60b79e24))
* **tir:** take only 0.0.0.0/0 as a firewall source for anyone ([f55a582](https://github.com/e2enetworks-oss/e2ectl/commit/f55a582c3b6a8c26fc36585869041456652bfb71))
* **tir:** tell a database that is not running to wait, not start ([337c86c](https://github.com/e2enetworks-oss/e2ectl/commit/337c86cffbd360ab7451f46316592e8bfd9c5aaf))
* **tir:** treat a running endpoint as ready when waiting ([a1b1365](https://github.com/e2enetworks-oss/e2ectl/commit/a1b136554dec7fd22cd8a8e8266da076bbca65fc))
* **tir:** treat a trailing slash as a folder for dataset downloads ([84a1a76](https://github.com/e2enetworks-oss/e2ectl/commit/84a1a76bd2f5180317b95508f0ddff057cd4e047))
* **tir:** treat an endpoint as committed only while its plan is committed ([52ce5f1](https://github.com/e2enetworks-oss/e2ectl/commit/52ce5f14f44e8f63c47dd27071b0266ba3f47583))
* **tir:** use --db-version and report changed from database edits ([4404362](https://github.com/e2enetworks-oss/e2ectl/commit/4404362f73bc2196d8cf56afce3a6c7ce79a04fc))
* **tir:** use customer terms in TIR output and errors ([5a81161](https://github.com/e2enetworks-oss/e2ectl/commit/5a811613ca6cadd0f19c23d653da5253dc5be4f4))
* **tir:** use one name for one thing across products ([f2a8612](https://github.com/e2enetworks-oss/e2ectl/commit/f2a8612f32d221b6dd9b50948a854904797b1985))
* **tir:** use one rule for error and exit codes, and document every code ([9bfa3d7](https://github.com/e2enetworks-oss/e2ectl/commit/9bfa3d72124d6fbc4c6a7f55e6118377a9dc8221))
* **tir:** use the current node names for health checks ([a86f194](https://github.com/e2enetworks-oss/e2ectl/commit/a86f194567b311b6894e7c1ee05bf99a13f6cf72))
* **tir:** verify startup-script attach and detach landed ([b6b4c25](https://github.com/e2enetworks-oss/e2ectl/commit/b6b4c2581048a29760c35c7e5cdf2f056e94625c))
* **tir:** wait for a stopped endpoint to stay stopped after an upgrade ([a341d37](https://github.com/e2enetworks-oss/e2ectl/commit/a341d37fcc8d2811d0abcee07b9c91918b3fc314))
* **tir:** wait for the container after a saved-image restore ([880b8b9](https://github.com/e2enetworks-oss/e2ectl/commit/880b8b99d51505f699803af1296f58e3b342125b))
* **tir:** warn that an async update clears the request history ([d2a1de0](https://github.com/e2enetworks-oss/e2ectl/commit/d2a1de06ed03bf94269b286d2f8d38f4c3fd0940))
* **tir:** warn when a partition change restarts the training cluster controller ([940267d](https://github.com/e2enetworks-oss/e2ectl/commit/940267d77fbf2eb3cbe0daa02b2011443def4472))
* **tir:** wire the private-cluster client into endpoint create ([287589a](https://github.com/e2enetworks-oss/e2ectl/commit/287589a8e494a06167d8e31aa7fd6f4fc4bc91fb))
* **tir:** word Auto Scaling Group failures in public terms ([ced33b1](https://github.com/e2enetworks-oss/e2ectl/commit/ced33b1faaef2cecda2a471367170f9be1efa7db))


### Internal

* **core:** share the typed-name confirmation ([83c1326](https://github.com/e2enetworks-oss/e2ectl/commit/83c132685e832a7d413c5d3437f88d2160fca2f2))
* **tir:** drop the unused endpoint ref method ([54b69f3](https://github.com/e2enetworks-oss/e2ectl/commit/54b69f35ecde6eeb1bdae96152b78bf4c0446873))
* **tir:** drop the unused endpoint row helper ([4fd4f86](https://github.com/e2enetworks-oss/e2ectl/commit/4fd4f86c0d1ecd08b94b96afd5f72435594c1eb4))
* **tir:** hide Auto Scaling Group internals by shape, not by name ([699839b](https://github.com/e2enetworks-oss/e2ectl/commit/699839bb5ab569373438597b6d71164ac46bbbd7))
* **tir:** hide load balancer internals by shape, not by name ([e798972](https://github.com/e2enetworks-oss/e2ectl/commit/e79897229edc4d459246b7de174c2b60bd39b2bf))
* **tir:** hide VM snapshot internals by shape, not by name ([571a951](https://github.com/e2enetworks-oss/e2ectl/commit/571a951afa52f763bb7291ce152b3a9d3b4c4d86))
* **tir:** keep private-cluster helpers private to the service ([b2a8b85](https://github.com/e2enetworks-oss/e2ectl/commit/b2a8b855c421cbba7a94291e0eef3e1824b38d3e))
* **tir:** match any failed create step code for databases ([0802677](https://github.com/e2enetworks-oss/e2ectl/commit/08026779e2991d9c01c8760f07a7d4a1d74ebde5))
* **tir:** match the vector database metrics failure by its neutral part ([f3b1112](https://github.com/e2enetworks-oss/e2ectl/commit/f3b1112210b6232051cb765e52318e79b6c97b45))
* **tir:** rename the instance product to container ([0a8d0cc](https://github.com/e2enetworks-oss/e2ectl/commit/0a8d0cc8760c2436795af49c84ab61a7dac6c712))
* **tir:** rename tir integration to tir external-integration ([1090972](https://github.com/e2enetworks-oss/e2ectl/commit/1090972be6028fe492ee4093b6800aac1d1970de))


### Chores

* release 0.8.5 ([42bec18](https://github.com/e2enetworks-oss/e2ectl/commit/42bec18884eeeceaeac61b42fd4cd8f8af178044))
* release 0.9.0 ([ef8848f](https://github.com/e2enetworks-oss/e2ectl/commit/ef8848f5dfae6549f8bb1b4041989c0d8c4e37e2))

## [0.8.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.7.0...v0.8.0) (2026-12-08)


### Features

* TIR Instances (Containers): create, start, stop, restart, resize and upgrade, with `--wait`; attach SSH keys, reserved and public IPs, security groups, datasets, SFS, PFS, startup scripts and alerts; read logs, events and metrics; save and restore images.
* TIR virtual machines and VPCs: the full VM lifecycle, including relaunch, plus VPC attachment and the same attachments as instances.
* Kubernetes: create and delete clusters, manage node pools and reserved IPs, read metrics, and merge the kubeconfig (a backup is kept first).
* Training clusters (Slurm): create, resize, restart, terminate and delete; manage nodes and jobs; attach storage and SSH keys.
* Storage: datasets, SFS, PFS and container registries, with repositories, tags and digest-pinned images. Credentials print only through `credential get`.
* Access and networking: SSH keys, security groups, reserved IPs, startup scripts, alerts with notification groups, and API tokens.
* `tir project member list` shows who can access a project and with which role.
* Each product lists its own plans and images, for example `tir instance plan list` and `tir kubernetes version list`.
* Long-running commands take `--wait` and `--wait-timeout`. If a step after a create or resize fails, the new resource's id is still reported and the command exits 1.

### Fixes

* `ssh-key create` refuses a private key on both platforms, including PuTTY and UTF-16 files.
* Passwords, API keys and tokens are hidden in API response previews, even when the preview is cut off.
* `myaccount lb get --json` always returns every key (null when the API leaves one out), and an HTTP backend group without servers reads as empty.
* Any command group typed on its own shows its help.
* The `configure` hint keeps the profile name you used.

## [0.7.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.6.2...v0.7.0) (2026-12-04)


### Changes

* Every MyAccount command now starts with `e2ectl myaccount`, for example `e2ectl myaccount node list`. Typing the old form names the new one.
* One spelling per concept: `<product> plan list`, `node os list` and `dbaas engine list`; node actions are direct (`node reboot <id>`, `node volume attach <id> --volume-id <id>`); flags that point at another resource end in `-id`; billing flags are the same on every product (`--billing-type`, `--committed-plan-id`, `--post-commit-behavior auto-renew|hourly`).
* `--alias` is now `--profile`, with `E2E_PROFILE`; `config set-default <profile>` and `config remove <profile>` take the name directly; MyAccount environment variables are `E2E_MYACCOUNT_PROJECT_ID` and `E2E_MYACCOUNT_LOCATION`. Profiles saved by 0.6 keep their key and token; run `e2ectl myaccount configure` once to choose the project and location again.
* `--json`: every list is under `items`, keys are snake_case, `action` values match the command, and profiles are reported as `profile` and `name`.
* Exit code 5 now means only "a read failed and is safe to retry". A create, update or delete that may have gone through exits 1.

### Features

* TIR: list accounts, projects, images and plans, and choose where TIR commands run with `e2ectl tir configure`.
* One setup for both platforms with `e2ectl configure`.
* EOS object storage: create buckets and access keys, and control which key can use which bucket.
* Node and volume snapshots with restore to a new image or volume, and `volume resize` to grow a volume.
* Nodes: reboot, deletion protection, `create --wait`, GPU, vCPU and RAM plan filters, and a renewal choice for committed billing; `upgrade` keeps the image.
* For scripts and AI agents: JSON errors on stderr, `--no-input`, documented exit codes, and global flags shown on every help page.
* `ssh-key create` returns the saved key when an identical one exists.

### Fixes

* The API key and token are hidden in every API error.
* Questions go to stderr, so piping output to `jq` no longer hides them.
* `help` works at any depth, and `--json` on a command group returns a JSON error instead of help text.
* `lb create` now sends the security group it is given.
* Plan listings no longer fail when E2E returns no GPU details for a CPU plan.

## [0.6.2](https://github.com/e2enetworks-oss/e2ectl/compare/v0.6.1...v0.6.2) (2026-06-04)


### Features

* Raise, track, and resolve MyAccount support tickets without leaving the terminal.

## [0.6.1](https://github.com/e2enetworks-oss/e2ectl/compare/v0.6.0...v0.6.1) (2026-05-06)

### Improvements

- DBaaS list and get output now show the database name and username, making it easier to identify databases and copy connection details into scripts or runbooks.

## [0.6.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.5.0...v0.6.0) (2026-05-06)

### New Features

- Manage DBaaS from the terminal: discover engines and plans, create databases, view connection details, reset passwords, manage network access, and delete databases without opening the MyAccount UI.
- Operate load balancers from the CLI: create public or internal load balancers, configure billing and routing, manage backends, attach VPCs, reserve public IPs, and update or delete load balancers as your application changes.
- Find SSL certificate IDs with `e2ectl ssl list` and use them directly when creating or updating HTTPS load balancers.
- Use the new DBaaS, load balancer, and SSL guides for copy-ready examples across interactive workflows and automation.

## [0.5.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.4.0...v0.5.0) (2026-04-26)

### Added

- Saved image workflows:
  - `e2ectl image list`
  - `e2ectl image rename`
  - `e2ectl image delete`
  - `e2ectl node action save-image`
- Saved-image node launches via `e2ectl node create --saved-image-template-id`, while keeping catalog `--plan` and `--image` validation explicit.
- Saved-image user documentation covering discovery, reuse, automation, and first-node workflows.

### Fixed

- Cleaned README badge links and saved-image guide formatting.
- Tightened test type assertions for undefined values.
- Hardened volume and VPC service/formatter edge cases.

## [0.4.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.3.0...v0.4.0) (2026-04-16)

### Added

- Project commands for listing, creating, and starring or unstarring MyAccount projects.
- Reserved IP commands for listing, reserving, attaching, detaching, and deleting public IP allocations.
- Security group commands, including node attach and detach workflows.
- Node upgrade support and explicit public IP detach actions.

## [0.3.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.2.0...v0.3.0) (2026-04-10)

### Features

- Volume, VPC, and SSH key management commands for create, list, get, and delete workflows.
- Catalog-driven node discovery and richer node action support, including power, image save, and attachment flows.
- Deterministic `--json` output across the main operator workflows for automation and scripting.

### Changed

- Adopted the scoped npm package name `@e2enetworks-oss/e2ectl`.
- Standardized auth and default context handling around saved profiles, alias defaults, and explicit overrides.
- Raised the supported runtime baseline to Node.js 24.

### Fixed

- Hardened config resolution and stale-default handling when environment credentials are complete.
- Centralized and softened MyAccount API error handling for more predictable CLI behavior.
- Tightened validation around node billing and discovery flows.
- Improved CI and release hardening, including integration-gated `develop` merges, coverage reporting, and npm publishing setup.

## [Unreleased]

## [0.2.0] - 2026-04-02

### Added

- Config profile management for importing credentials, listing profiles, and setting default project and location context.
- Node lifecycle commands for listing, inspecting, creating, and deleting MyAccount nodes.
- Catalog-driven node discovery for operating systems, hourly plans, committed billing options, optional family filtering, clearer E1 custom-storage output, and valid plan/image combinations.
- Node action commands for power control, image save, and SSH key, volume, and VPC attachment workflows.
- Block storage volume, VPC, and SSH key management commands.
- Deterministic `--json` output for automation and scripting.
