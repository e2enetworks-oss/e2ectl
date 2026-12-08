# Changelog

All notable changes to this project will be documented in this file.

## [0.8.0](https://github.com/e2enetworks-oss/e2ectl/compare/v0.7.0...v0.8.0) (2026-12-08)


### Features

* **core:** add waitForStatus and the --wait-timeout parser ([2ec8012](https://github.com/e2enetworks-oss/e2ectl/commit/2ec8012a340742f319608fb8b0fecf71539f90da))
* **http:** read the API errors field when the message is only a reason phrase ([be684db](https://github.com/e2enetworks-oss/e2ectl/commit/be684db19af370ce77f908cfcfa5e45eac3feb0f))
* **tir:** add instance attach and detach commands ([7c988d0](https://github.com/e2enetworks-oss/e2ectl/commit/7c988d0c1c0608973a009914e8c94ef8a6fbc9e8))
* **tir:** add shared notebook attachment routes and VM fields ([775a4fc](https://github.com/e2enetworks-oss/e2ectl/commit/775a4fcd3edb2c2b2130285fa071c87f378f855e))
* **tir:** add the kubernetes command group ([f106016](https://github.com/e2enetworks-oss/e2ectl/commit/f10601696889d4783140978eb980b59b8e8cd0c6))
* **tir:** add the positive id helpers and the mount-path parser ([6f02d01](https://github.com/e2enetworks-oss/e2ectl/commit/6f02d01986b5250617f723d9b83de44ddfc4cc34))
* **tir:** add the shared notebook client and guard for instances and VMs ([4d44e93](https://github.com/e2enetworks-oss/e2ectl/commit/4d44e93149473859524aadf5200f782786dcabd2))
* **tir:** add tir alert, tir alert group and tir token ([7cc9f08](https://github.com/e2enetworks-oss/e2ectl/commit/7cc9f08d9f06a279f567dadca67e6c486e1097b4))
* **tir:** add tir dataset with credential get; keys never print elsewhere ([2493724](https://github.com/e2enetworks-oss/e2ectl/commit/249372485e79da8da872efe873a41048e644c462))
* **tir:** add tir instance lifecycle, logs, metrics and saved images ([de1ad10](https://github.com/e2enetworks-oss/e2ectl/commit/de1ad107ea3d3f8f5f5dae505ed787e2b88ea126))
* **tir:** add tir pfs with --wait and the Delhi-only location check ([05259c6](https://github.com/e2enetworks-oss/e2ectl/commit/05259c6dc8c3ff9452363873d1054e3a2e1928c0))
* **tir:** add tir registry with credential get, repositories, tags and digest-pinned image refs ([04d93be](https://github.com/e2enetworks-oss/e2ectl/commit/04d93be1326f8345e501f69264716be1714f5435))
* **tir:** add tir reserved-ip list, create and delete ([e641551](https://github.com/e2enetworks-oss/e2ectl/commit/e6415514bb4110dca94f05f376d76beaf05cb148))
* **tir:** add tir reserved-ip reserve --training-cluster-id ([d7a2b57](https://github.com/e2enetworks-oss/e2ectl/commit/d7a2b571ed368381f0c2477227612107bcab856c))
* **tir:** add tir security-group list, get, create, update and delete ([d4f7cff](https://github.com/e2enetworks-oss/e2ectl/commit/d4f7cff956c90f647d05eba3f0ef6291c3fa9da8))
* **tir:** add tir sfs list, get, create, update and delete ([9f6645d](https://github.com/e2enetworks-oss/e2ectl/commit/9f6645d61348c03e3193c0652314958d76a66294))
* **tir:** add tir ssh-key list, get, create and delete ([a9057aa](https://github.com/e2enetworks-oss/e2ectl/commit/a9057aa9c793e463a711af02535c7e1bca3decfb))
* **tir:** add tir startup-script list, get, create, update and delete ([136cfe5](https://github.com/e2enetworks-oss/e2ectl/commit/136cfe5288dfc88ad14c91c3a7f2047c3774c726))
* **tir:** add tir training-cluster ([437abb8](https://github.com/e2enetworks-oss/e2ectl/commit/437abb8952f0fa2d7af89a841c2fcf5a5a4a0e38))
* **tir:** add tir vm commands ([e35f20a](https://github.com/e2enetworks-oss/e2ectl/commit/e35f20aa3aca28405e6cfb858b5544f130581600))
* **tir:** add tir vpc commands ([9325d08](https://github.com/e2enetworks-oss/e2ectl/commit/9325d08a9ef67ced1774d754cf7de087093472f1))
* **tir:** ask before tir reserved-ip create charges a month ([0b0e11b](https://github.com/e2enetworks-oss/e2ectl/commit/0b0e11b8bcfd2c8e90d55716e6aa860b93850d34))
* **tir:** extend reserved-ip reserve to instances and VMs ([8f8307d](https://github.com/e2enetworks-oss/e2ectl/commit/8f8307d2d14ea31d31a238c37d577b73cd3f39fe))
* **tir:** let each product list its own plans and images ([f1db6f5](https://github.com/e2enetworks-oss/e2ectl/commit/f1db6f5638957c9d8c60df554ee7730de147ec07))
* **tir:** list a TIR project's members and their roles ([fee0847](https://github.com/e2enetworks-oss/e2ectl/commit/fee0847cdaba0d9e8fc947748ffdc612fbb03038))
* **tir:** share afterWrite and the public product names for TIR errors ([542e983](https://github.com/e2enetworks-oss/e2ectl/commit/542e983a93e5a7d90639dbc0ec371d44ff256413))
* **tir:** share error rewriting, the API error text and a minimum-integer check ([5c46268](https://github.com/e2enetworks-oss/e2ectl/commit/5c46268abd2cef3b2aded959e783ef133c65ad1b))
* **tir:** split TIR 403s by text and add the shared status and timeout helpers ([3b28c1d](https://github.com/e2enetworks-oss/e2ectl/commit/3b28c1d981ba9f67d88a4fe31a98be55c85f96d0))
* **tir:** TIR compute products, access, storage and Kubernetes in e2ectl ([e924bb0](https://github.com/e2enetworks-oss/e2ectl/commit/e924bb0f098218b36c5fdb77f0fdbbd000eaee69))


### Fixes

* **cli:** define the moved tir commands before the CLI starts ([fa5b8cf](https://github.com/e2enetworks-oss/e2ectl/commit/fa5b8cf4faef3b469d20be982f1ed0fa6712acbb))
* **cli:** keep the moved-command hint to the typed command words ([a52af37](https://github.com/e2enetworks-oss/e2ectl/commit/a52af377105017836679d58f5a614a1d5d817c61))
* **cli:** match moved tir commands by their own names only ([06727ee](https://github.com/e2enetworks-oss/e2ectl/commit/06727eea7d176736ac0ae0c6d969c442993c89c2))
* **cli:** show help for any command group typed on its own ([9ecb1ae](https://github.com/e2enetworks-oss/e2ectl/commit/9ecb1ae35bc6397699187b95d398a8e0060fd952))
* **config:** keep the named profile in the configure hint ([ff23131](https://github.com/e2enetworks-oss/e2ectl/commit/ff2313171d818b1ef94af429ab37d6951c980945))
* **config:** name the profile-saving command when no profile exists ([aef3bf1](https://github.com/e2enetworks-oss/e2ectl/commit/aef3bf187b7f5fc914f3f13e52092cb5fe02696f))
* **core:** keep the symlinked bak refusal message ([8ecd087](https://github.com/e2enetworks-oss/e2ectl/commit/8ecd087f046c79068b4e536ed0df5672149a52de))
* **core:** make the waitForStatus timeout a deadline and report a failed last read ([7b60c60](https://github.com/e2enetworks-oss/e2ectl/commit/7b60c600251d42a7028f7541c7478a153d3fd26b))
* **core:** show the ids a failed multi-id command already changed in human output ([2ad33e1](https://github.com/e2enetworks-oss/e2ectl/commit/2ad33e1a443a3bc5ee84d63a4395d3dfa4e93eb6))
* **core:** skip an empty Done line and refuse a wait timeout that overflows ([b960b88](https://github.com/e2enetworks-oss/e2ectl/commit/b960b88e2c4e3bfda213e8a3399884798ed5cf3e))
* **core:** wait check failures exit 1, never the retryable 5 ([fc7aede](https://github.com/e2enetworks-oss/e2ectl/commit/fc7aede97f8b36608ea0c7d4067c44a3ab7e2dae))
* **http:** call error rows other than rules "Item" instead of guessing a singular ([4f9a4f4](https://github.com/e2enetworks-oss/e2ectl/commit/4f9a4f49527c487c41a5845ba2a143d3495cedb4))
* **http:** mask the key and token in the raw API errors handed to services ([034d582](https://github.com/e2enetworks-oss/e2ectl/commit/034d582c20fb366263e890d0be2496726f782696))
* **http:** read a bare failure body only when it has the field-error shape ([048b9dd](https://github.com/e2enetworks-oss/e2ectl/commit/048b9dda826d053e23aa7c11a2efbe4c2664ce05))
* **http:** redact api_key and auth_token in response previews ([2eb1dd7](https://github.com/e2enetworks-oss/e2ectl/commit/2eb1dd7281140f9034ef970089857775361d04c3))
* **http:** redact passwords in response previews, even when cut off ([43abba9](https://github.com/e2enetworks-oss/e2ectl/commit/43abba9140834c36fbefeb66dd22889557bce76f))
* **lb:** keep every lb get --json key as null when the API leaves a field out ([2421a6d](https://github.com/e2enetworks-oss/e2ectl/commit/2421a6d8c81592a9949f341affe73166fb0b91a9))
* **lb:** treat an HTTP backend group without servers as empty ([bd9c334](https://github.com/e2enetworks-oss/e2ectl/commit/bd9c334420419e5244279143fe85c8263b53dd45))
* **ssh-key:** catch PuTTY keys anywhere and word the refusal for any input ([29c9f72](https://github.com/e2enetworks-oss/e2ectl/commit/29c9f72e3b7e9ee737b17b3240477f77df962888))
* **ssh-key:** refuse a private key in ssh-key create ([d29026f](https://github.com/e2enetworks-oss/e2ectl/commit/d29026f05cd141b5dcdb5c9b9d3f66cc2ee696c2))
* **ssh-key:** refuse a UTF-16 private key too ([1931b31](https://github.com/e2enetworks-oss/e2ectl/commit/1931b31c2a5db8248eaa7fb7da6dd19a81520b05))
* **tir:** accept only an IPv4 cidr_ip in security group rules ([813866a](https://github.com/e2enetworks-oss/e2ectl/commit/813866aabee7375ac3200d6c2a8387e2554d78eb))
* **tir:** address kubernetes review round one ([5844fd1](https://github.com/e2enetworks-oss/e2ectl/commit/5844fd16812ac9d327288c4dd71ec2c9c5f8a036))
* **tir:** align plan, image and instance output with the docs ([9b34daa](https://github.com/e2enetworks-oss/e2ectl/commit/9b34daa5fd01f328263bf7edba27208ba403dfc2))
* **tir:** apply the instance attach/detach review findings ([b238289](https://github.com/e2enetworks-oss/e2ectl/commit/b238289550efa6773dfd5d28c7db128a4760e651))
* **tir:** apply the training review follow-ups ([867eac5](https://github.com/e2enetworks-oss/e2ectl/commit/867eac5ca65f492990257455476e6c9a7ce3a05b))
* **tir:** apply the training-cluster review fixes ([5e296d2](https://github.com/e2enetworks-oss/e2ectl/commit/5e296d24b3460306e7e8c1b037104731b7f36272))
* **tir:** apply the vm and vpc attach review findings ([2eb4ba9](https://github.com/e2enetworks-oss/e2ectl/commit/2eb4ba95c46ce1cf0233451f41e83b4a7a929703))
* **tir:** capitalise the reserved IP reserve refusal ([4d2ea41](https://github.com/e2enetworks-oss/e2ectl/commit/4d2ea41b4c38fa161df23235bad68ff120cefe23))
* **tir:** carry the LoadBalancer pool warning in the JSON envelope ([60991b9](https://github.com/e2enetworks-oss/e2ectl/commit/60991b96d246b3df0b1a48477d590f5b8eb239ba))
* **tir:** catch more private key forms in tir ssh-key create ([c2b72f7](https://github.com/e2enetworks-oss/e2ectl/commit/c2b72f7e388e2d30e53ab1fc91f25f5dd0a77315))
* **tir:** check a repository exists before deleting it, and record what a tag delete took ([e09d40b](https://github.com/e2enetworks-oss/e2ectl/commit/e09d40bf7913bf68fe02948d9f174c1b8ce87d54))
* **tir:** check an alert is an instance alert before attaching ([b2f5724](https://github.com/e2enetworks-oss/e2ectl/commit/b2f57244605acdd7bdb3bb0764ad446f3abbf31c))
* **tir:** check SSH for registry and public images before a write ([730a792](https://github.com/e2enetworks-oss/e2ectl/commit/730a7924d33139a95b1b1dcad182775b29e16078))
* **tir:** clarify vpc rules and part-way startup-script updates ([05b1314](https://github.com/e2enetworks-oss/e2ectl/commit/05b1314c49812af692820284db42601040aa818a))
* **tir:** confirm and explain tir reserved-ip reserve ([bfe9a3d](https://github.com/e2enetworks-oss/e2ectl/commit/bfe9a3d86665c5f2b80f2c6a1c36987199b550ba))
* **tir:** exit 1 for a missing dataset key or registry host, which a retry does not fix ([48fd029](https://github.com/e2enetworks-oss/e2ectl/commit/48fd0295a542534b33a55e8c1a0133703c48156e))
* **tir:** gate saved-image restore and delete on the saved image status ([c6e476d](https://github.com/e2enetworks-oss/e2ectl/commit/c6e476d21b8161d305767669be04a6f0bcffbafa))
* **tir:** give ssh-key detach its own missing-flag message ([2cba58d](https://github.com/e2enetworks-oss/e2ectl/commit/2cba58d8ccd5db56ece60401035bed34cf466e7d))
* **tir:** keep a kubeconfig backup before merging ([e3c0006](https://github.com/e2enetworks-oss/e2ectl/commit/e3c0006f7923df74c592cd27b7f6a1c6cdcd0968))
* **tir:** keep access writes safe after they succeed ([dd07ef5](https://github.com/e2enetworks-oss/e2ectl/commit/dd07ef5e792127d38ea9188cbe44a5f9ada98abb))
* **tir:** keep dataset keys off the printed mc alias command ([57beaff](https://github.com/e2enetworks-oss/e2ectl/commit/57beaff34c21a010f5f2a99ad63a5c692c83263f))
* **tir:** keep teammate SSH keys on an instance ssh-key change ([ebaa995](https://github.com/e2enetworks-oss/e2ectl/commit/ebaa995d402ca0cd7021f7c24639dddfb9219185))
* **tir:** keep the written id and exit 1 when a step after a create or resize fails ([17a033d](https://github.com/e2enetworks-oss/e2ectl/commit/17a033dfe9c712081fcd79ffd26c78014ba0f669))
* **tir:** keep timeouts, rate limits and auth failures on token delete ([958e116](https://github.com/e2enetworks-oss/e2ectl/commit/958e116bd2d9c98a01f9e772982e0266c0bcf24a))
* **tir:** leave already attached groups out of done ids when a vm attach fails ([5b71958](https://github.com/e2enetworks-oss/e2ectl/commit/5b719584753388ae7580f57e88f51e459b9cc4b6))
* **tir:** let the saved-image lookup own the not-found reply ([c48bb60](https://github.com/e2enetworks-oss/e2ectl/commit/c48bb601466c7ad140719c6c4523fa144ff39296))
* **tir:** match the console on start, restart and convert states ([b39a2a6](https://github.com/e2enetworks-oss/e2ectl/commit/b39a2a65412d620203db978273243b84e1fb7cb0))
* **tir:** name side nouns and explain the last security group refusal ([331f221](https://github.com/e2enetworks-oss/e2ectl/commit/331f221f64c65b50fe6f55bde83fe333439d08cb))
* **tir:** name the permission kubernetes commands need ([f0524a5](https://github.com/e2enetworks-oss/e2ectl/commit/f0524a5e87219775bd12d20873deb2261df2a2ef))
* **tir:** name the project in TIR_FORBIDDEN only when the call sent it ([9e85ec8](https://github.com/e2enetworks-oss/e2ectl/commit/9e85ec8be6b4ba43e668d1bcba289f59b139a13d))
* **tir:** name the single-host limit in security-group update help ([2bdf21a](https://github.com/e2enetworks-oss/e2ectl/commit/2bdf21a43d2b5f944cf7e5eda85391ca059ed88f))
* **tir:** narrate a waiting VM delete on stderr ([2aa5d76](https://github.com/e2enetworks-oss/e2ectl/commit/2aa5d76bfdbf1b509983ab0a21a40caf7e3d5e61))
* **tir:** need a full condition when alert update changes the metric ([164f8d0](https://github.com/e2enetworks-oss/e2ectl/commit/164f8d0f470036cf398eff58c267a1d8e3316db5))
* **tir:** point alert create help at instance alert attach ([4d3a87c](https://github.com/e2enetworks-oss/e2ectl/commit/4d3a87c67727e3e1703628a54d5f23ac508d10b1))
* **tir:** point the floating IP detach hint at the instance ([d8b4220](https://github.com/e2enetworks-oss/e2ectl/commit/d8b4220016fc935ff3ead4809eeff0308d1e3ed7))
* **tir:** re-read a notification group after update ([9f311c4](https://github.com/e2enetworks-oss/e2ectl/commit/9f311c4c9730d513518ecd93d6d7db3b2e1dceb6))
* **tir:** refuse a mount path that starts with a double slash ([7dcce35](https://github.com/e2enetworks-oss/e2ectl/commit/7dcce35f6a424e9f332eaf23c507aec29b3f7a41))
* **tir:** refuse a private key in tir ssh-key create ([f68dee2](https://github.com/e2enetworks-oss/e2ectl/commit/f68dee27c4672ba49d4665accc8ecf24b7c8efd2))
* **tir:** refuse a UTF-16 private key in tir ssh-key create ([fbe6067](https://github.com/e2enetworks-oss/e2ectl/commit/fbe606756bf34f7367a600d031f5f522acac0b24))
* **tir:** refuse a webhook group update with exit 1 and correct text ([84a7d58](https://github.com/e2enetworks-oss/e2ectl/commit/84a7d58499740622fd6a618b8ca25ba3faade41d))
* **tir:** refuse Block datasets whatever the API's case ([5bcd85c](https://github.com/e2enetworks-oss/e2ectl/commit/5bcd85cdcad69d3d51e538f3345d8104a098e3a1))
* **tir:** refuse writes while an instance is saving an image ([e7f8f34](https://github.com/e2enetworks-oss/e2ectl/commit/e7f8f3407909a1640f435e232809d02485f05a68))
* **tir:** rename the saved-image and plan codes and list the instance codes ([0d948eb](https://github.com/e2enetworks-oss/e2ectl/commit/0d948ebb17ba01c41e3d90b585027d7a8ac4c38f))
* **tir:** report a part-way startup-script update as TIR_WRITE_UNCERTAIN ([757dfa5](https://github.com/e2enetworks-oss/e2ectl/commit/757dfa56e6ae3c5c4f1ce6d14d5c457a676009c1))
* **tir:** report a settling dataset delete as busy and make the registry login line paste-safe ([ca17ce2](https://github.com/e2enetworks-oss/e2ectl/commit/ca17ce2b08c2285f3becdb832a0b921b330644bf))
* **tir:** report an unchanged kubeconfig on cancel and reuse charge text ([01bce4d](https://github.com/e2enetworks-oss/e2ectl/commit/01bce4dbdda95a2747242197c6d31b5db5daf181))
* **tir:** report the SSH keys that landed when the check read fails ([8d5e8e1](https://github.com/e2enetworks-oss/e2ectl/commit/8d5e8e1318bdddff0f69bf460431e2ca15822555))
* **tir:** require ports on CustomTCP and CustomUDP security group rules ([0dd5ba1](https://github.com/e2enetworks-oss/e2ectl/commit/0dd5ba16148d45c189cb3e7d984a51abb9f143dc))
* **tir:** resolve private image digests through the registry ([c28111e](https://github.com/e2enetworks-oss/e2ectl/commit/c28111e433b7b1123e1e0bf97790566dfae533fc))
* **tir:** resolve the project before asking to delete an SFS ([4cb4d6e](https://github.com/e2enetworks-oss/e2ectl/commit/4cb4d6e4cf548dfc5af4f216974d7828a7ccb6e6))
* **tir:** retry a dataset wait read whose status sync failed once ([85be985](https://github.com/e2enetworks-oss/e2ectl/commit/85be9858cf9c293d946798da83eb659b51ad4a51))
* **tir:** return cancelled on promptable instance detach and attach results ([395bb19](https://github.com/e2enetworks-oss/e2ectl/commit/395bb191b411c609f84c0f8a804469aad9930460))
* **tir:** return stable mount fields on SFS and PFS attach ([fa081b5](https://github.com/e2enetworks-oss/e2ectl/commit/fa081b5a6555d9ae5ca123043ce5cc9547ed9ca9))
* **tir:** say a convert starts a stopping or failed instance too ([d4ba665](https://github.com/e2enetworks-oss/e2ectl/commit/d4ba665d0904edc512a62e20a71caef60c6cba20))
* **tir:** send a PFS reached through tir dataset to tir pfs ([2887afe](https://github.com/e2enetworks-oss/e2ectl/commit/2887afe9b83a29a4dce76efa59a6b0938fa2a613))
* **tir:** send encryption_type sse-kms with an encrypted disk dataset ([b9d0acd](https://github.com/e2enetworks-oss/e2ectl/commit/b9d0acd2604ec7925c5dee7fcaa56d28204b24fe))
* **tir:** send the full condition whenever an alert's metric changes ([e5bfac7](https://github.com/e2enetworks-oss/e2ectl/commit/e5bfac7ba0a7bd3cd59b55bc153fe7749d6dcec0))
* **tir:** share ssh-key steps and skip attached groups ([39a23d1](https://github.com/e2enetworks-oss/e2ectl/commit/39a23d1b96b845c28835140a34a11f7579a209b9))
* **tir:** show vpc security group rules with their address ([19562f0](https://github.com/e2enetworks-oss/e2ectl/commit/19562f09dc876c303bfc25c60a8371284b2514bd))
* **tir:** simplify and punctuate the busy dataset delete error ([4223303](https://github.com/e2enetworks-oss/e2ectl/commit/42233035109abf108d7a16080738bbcf0f447f64))
* **tir:** state the single-host limit for security-group rules ([9dd0f90](https://github.com/e2enetworks-oss/e2ectl/commit/9dd0f90d662f03e001a4fbb1189c176ace982c64))
* **tir:** take one reserved IP id on instance attach and detach ([9cb8a9e](https://github.com/e2enetworks-oss/e2ectl/commit/9cb8a9ec346e779784117da0a61a11958b57e70a))
* **tir:** tighten instance ssh-key detach safeguards ([f4a2bb2](https://github.com/e2enetworks-oss/e2ectl/commit/f4a2bb23664412876e1ac8fa53ea7708a73b280c))
* **tir:** treat an unreadable 2xx reply to a write as TIR_WRITE_UNCERTAIN ([e0b1040](https://github.com/e2enetworks-oss/e2ectl/commit/e0b10406ae152d5c883fcba80d6109c43dfc0871))
* **tir:** use one name-taken code and exit for create and rename ([7ae7ddf](https://github.com/e2enetworks-oss/e2ectl/commit/7ae7ddf33b05c07345c1307109723d90f01fe3b9))
* **tir:** use readable status words in instance messages ([203b6c7](https://github.com/e2enetworks-oss/e2ectl/commit/203b6c7d96a9985eda3e8f9b72a893a670986829))
* **tir:** warn about port 22 on the default SSH group too ([da337cb](https://github.com/e2enetworks-oss/e2ectl/commit/da337cb880d6fedfa72156560e477f33f653422a))
* **tir:** warn when ssh-key create keeps the saved name ([57d4554](https://github.com/e2enetworks-oss/e2ectl/commit/57d455415d504e5c9aed579099d97aadd173aa6d))
* **tir:** write security group rules before the rename in update ([d912a70](https://github.com/e2enetworks-oss/e2ectl/commit/d912a70edafd83c85c94b9bf5ab7db4c9e1a1a30))


### Internal

* **tir:** reuse TirContextOptions for alert and token options ([754a934](https://github.com/e2enetworks-oss/e2ectl/commit/754a9344db94f76ee52b88066248b285f86ed7a9))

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
