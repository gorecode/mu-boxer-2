# Очистка remote-веток — 2026-12-02

По прямому поручению владельца: включён `delete_branch_on_merge`, удалены 103
неактуальные head-ветки. Локальные ветки/checkout и все LFS stores сохранены.
Перед каждым атомарным пакетом удаления Git проверял точный ожидаемый SHA
через compare-and-delete lease; новый tip отвергал весь пакет. Force-update
веток или переписывания истории не было. После удаления список GitHub прочитан снова.

86 вершин подтверждены точным head смёрженного в main PR либо ancestry.
Остальные 17 имели уникальную историю, поздние служебные коммиты или старые
эскизы/документы: перед удалением созданы и проверены lightweight архивные теги.

## Сохранённая история

| Бывшая ветка | SHA | Архивный тег |
| --- | --- | --- |
| `feature/agent-issue-46` | `9d8c9274d36b08b18f773f162b3e8f42111f40a6` | [`archive/2026-12-02/agent-issue-46`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/agent-issue-46) |
| `feature/agent-issue-136` | `73e1938195a691ad277278d8f90b18f663f1107b` | [`archive/2026-12-02/agent-issue-136`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/agent-issue-136) |
| `feature/approved-comic-ui-design-20261130` | `7d437f4175759db57cf42e767915e661b44a235d` | [`archive/2026-12-02/approved-comic-ui-design-20261130`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/approved-comic-ui-design-20261130) |
| `feature/control-responsiveness-spec` | `c6947e7d3d2ce71bc1adcbb63e0bcae13df55435` | [`archive/2026-12-02/control-responsiveness-spec`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/control-responsiveness-spec) |
| `feature/cross-keypose-drafts` | `e64efca278687167344f8207d76051ab8c03b955` | [`archive/2026-12-02/cross-keypose-drafts`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/cross-keypose-drafts) |
| `feature/crouch-block-previews` | `5d8268b2d23bb1312a1a7fd0673a20b65a39f43a` | [`archive/2026-12-02/crouch-block-previews`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/crouch-block-previews) |
| `feature/head-hook-previews` | `4957c56cd1df4a4f2ad69b6429d5de5aa3c0033c` | [`archive/2026-12-02/head-hook-previews`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/head-hook-previews) |
| `feature/jab-keypose-preview` | `3c61a15aeb914cb06a79e50beba879f345a86023` | [`archive/2026-12-02/jab-keypose-preview`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/jab-keypose-preview) |
| `feature/kick-previews` | `a95e18282615afbf730e2d03318ebf4e51790514` | [`archive/2026-12-02/kick-previews`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/kick-previews) |
| `feature/kick-special-previews` | `633cd547972788b450cb599f8dc56a72493d5c9f` | [`archive/2026-12-02/kick-special-previews`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/kick-special-previews) |
| `feature/rear-kick-previews` | `f33bf59ed563de1fdee8e5c80deaa45192be9276` | [`archive/2026-12-02/rear-kick-previews`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/rear-kick-previews) |
| `feature/special-move-gifs` | `ac15b72c2377e4e619c0291b4091ffafeeca94af` | [`archive/2026-12-02/special-move-gifs`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/special-move-gifs) |
| `feature/standing-uppercut-previews` | `5ebeecbe7145bf75ccd4bc9f533a95dafd38542d` | [`archive/2026-12-02/standing-uppercut-previews`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/standing-uppercut-previews) |
| `feature/swarm-ci-timeout-20261129` | `636049dc964e79f8c3f016dc5fb8a2c505484a03` | [`archive/2026-12-02/swarm-ci-timeout-20261129`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/swarm-ci-timeout-20261129) |
| `feature/ui-reference-acceptance-20261130` | `1868806ceb7757a6b730b6b3d9e64cfa421800d4` | [`archive/2026-12-02/ui-reference-acceptance-20261130`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/ui-reference-acceptance-20261130) |
| `feature/uppercut-hop-preview` | `cb78e7658d0a4289a1c8cbca3e4a34e0cd8861b3` | [`archive/2026-12-02/uppercut-hop-preview`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/uppercut-hop-preview) |
| `feature/worker-move-previews` | `404135a6b50b2e6bbacb51e8c44d95124c8bbdeb` | [`archive/2026-12-02/worker-move-previews`](https://github.com/gorecode/mu-boxer-2/tree/archive/2026-12-02/worker-move-previews) |

Старые ссылки вида `/tree/feature/...` после очистки могут не открыться.
Для этих материалов используйте указанный тег или полный SHA; архивные теги
не предназначены для захвата задачи роя.

## Оставлены активными

- `feature/agent-issue-143` — `4d6061d3b025408afbeaf08a32032f731d52af06`.
- `feature/agent-issue-144` — `f5461a7c0d9825c738fa2de8e1a947f2922c070a`.
- `feature/agent-issue-145` — `1fa9274ca4ba72d85d0a6910567e3af7ffed5d22`.
- `main` — `767d70f4f8e62b364d22b9deaeedb1d9b69b4fec`.

## Удалённые ветки

| Ветка | Проверенная вершина |
| --- | --- |
| `feature/agent-factory-skills` | `a01cad1ae03dac2cc60f6899364c5d9c19e65fd7` |
| `feature/agent-issue-30` | `6251afdd34b1be3647175e44dbebefbdc73cd113` |
| `feature/agent-issue-31` | `5a49ccbad6b89e3ea8afe500cbae0ec2dcf80617` |
| `feature/agent-issue-32` | `2a5fa6bd731e83675869c8765a9293e15517f781` |
| `feature/agent-issue-33` | `48006efd8edfd9edc300a06ed61a21f8916acc3a` |
| `feature/agent-issue-35` | `34b51163bf8bb82b6056b697cac8f68b83fa014c` |
| `feature/agent-issue-36` | `623f5508e7f575f76b622dcbe6ba5390c28ff33a` |
| `feature/agent-issue-37` | `7e6736dc3f1d6fe153c1d2236c78b3b6510fa1c3` |
| `feature/agent-issue-38` | `f2c61c0bfdd66a14715bf7c04f6b563f90e79d2e` |
| `feature/agent-issue-39` | `9cc227c35c50b1d046167b35881481662ace6d53` |
| `feature/agent-issue-40` | `1280219c3507eda766bcf00cfb8d5037903e2c5b` |
| `feature/agent-issue-41` | `ca88c6565dc66c4bfd05b17a952f468c174fe798` |
| `feature/agent-issue-42` | `f2d06134aea1503434c476b968982a0750d55e88` |
| `feature/agent-issue-43` | `406a0fa8f6ae0fa8f68e80c67d474faa9daf8052` |
| `feature/agent-issue-44` | `a06c59ce86f6f01baf9c680c64f287cefc7f0829` |
| `feature/agent-issue-45` | `66206c00f6e4cf28e6db19b567796a29810f8a37` |
| `feature/agent-issue-46` | `9d8c9274d36b08b18f773f162b3e8f42111f40a6` |
| `feature/agent-issue-47` | `2ef54e945e12d62d6d82fa1c36069deafda147d2` |
| `feature/agent-issue-48` | `424af687c52acdbffef543d6ca5ef85361e25c3b` |
| `feature/agent-issue-49` | `63662f391b06c053c1e0d407e427c8ec3e245d03` |
| `feature/agent-issue-50` | `bed8e3d74c96957742d5b4df0ca70d725d5e4e72` |
| `feature/agent-issue-52` | `22dd902f051a5fe2b4a5079deceeb313f31a53a4` |
| `feature/agent-issue-53` | `8d14b90aeaa7e8a80a00ee76013934b1d0c8922a` |
| `feature/agent-issue-54` | `c3b20c9bd1f6aa8c222e41afb560bda7b1ed77ef` |
| `feature/agent-issue-82` | `c0c4b90741fcc21a4ec09688bbb84288a901337c` |
| `feature/agent-issue-83` | `1cbdf9163ef09462ad9310fe70183928fc53f0a9` |
| `feature/agent-issue-84` | `76066a6bc7bb2cec2816b25fab66dc77259494d8` |
| `feature/agent-issue-85` | `f7b0bf4783558f5c0cd86311cfa7dbba1601aa64` |
| `feature/agent-issue-86` | `72ce036b4f5b626c3a88e2635a6b4048406c8801` |
| `feature/agent-issue-87` | `dc045d3fe69106a2bb7d483dfab14ab62cc469dc` |
| `feature/agent-issue-88` | `9c597a5951598acbdc0d1c113eea2b396f73ed01` |
| `feature/agent-issue-98` | `55c09b7ab5a167f64758afb83b17295695949c4e` |
| `feature/agent-issue-99` | `6e55083d7ad5b24bc76426a3d27f628022a458e6` |
| `feature/agent-issue-100` | `4ca83bfe9810812e5a5a47548d1020d90d203150` |
| `feature/agent-issue-101` | `9943e7149d3111c4782babdb2ff192ad150f6cd4` |
| `feature/agent-issue-102` | `97758f15bca3a35f6cdd47d072eee465707401f0` |
| `feature/agent-issue-103` | `f6a3b36481ef5293bbabc3b056c71ef0b5a7d630` |
| `feature/agent-issue-104` | `9b99c6a1d45ccac67072ef2f52db7515b0cb9d3e` |
| `feature/agent-issue-105` | `ecc06b23a20050a55d305261653b4f7e54202945` |
| `feature/agent-issue-106` | `a6aa99217513661ff0cba7a541a90ed0029cdfce` |
| `feature/agent-issue-107` | `79df55e1ef2b524e8e7cc4cd9907f61449fff2a1` |
| `feature/agent-issue-118` | `5658581294f5b9d0fd69773391b615643839dec2` |
| `feature/agent-issue-119` | `c629fa3cc0b5429e8cfbbde0115a19ec4c1be837` |
| `feature/agent-issue-121` | `51ee5ab92bb8aff8fff42fed359559de2cb35f96` |
| `feature/agent-issue-122` | `ddee57222875746b6760d5afcff51760e963f1e8` |
| `feature/agent-issue-123` | `180dbfca0c0ae9686a9bf51be16ef1b277aee241` |
| `feature/agent-issue-129` | `2365461d6fa3f2e1c01ef0b1b4d3d52926b9333c` |
| `feature/agent-issue-130` | `d5c0e686a3b2031fdb1bc8fb87a32a671ea52989` |
| `feature/agent-issue-133` | `7fb6036f0e955dcef6775298d7a84dfb86534855` |
| `feature/agent-issue-134` | `aa80b244e2d4173e6a90418c1edb5688c089f5f4` |
| `feature/agent-issue-135` | `8517a1ba2531b83e97b488ae3675798697b930c6` |
| `feature/agent-issue-136` | `73e1938195a691ad277278d8f90b18f663f1107b` |
| `feature/agent-issue-137` | `1d6f05a5c569f18023b31c48c7a879fc9eef97ed` |
| `feature/approved-comic-ui-design-20261130` | `7d437f4175759db57cf42e767915e661b44a235d` |
| `feature/boxer-animation-flow` | `8a9e898c9cb39ba6154d055bfd38ec2d9606820d` |
| `feature/boxer-arsenal` | `e7d1c973a889868d5702d5ca32ecc37e7cae11b6` |
| `feature/boxer-four-frame-walk` | `3a1f95b9fb46d008f1d15352d782bf0db862bf79` |
| `feature/boxer-heavy-hooks` | `d0159a38203a776c800bee35d62cdea9397eaa67` |
| `feature/boxer-specials` | `a8196739cf8100dc3be6d2732b91a17c1a201da5` |
| `feature/boxer-walk-study` | `77596e8d508f0d256cd6c9bf4049b9ab2a8eee41` |
| `feature/ci-check-timeout-35` | `1dbf2e777538b61cf357603a4c5a7fdac84313df` |
| `feature/ci-shard-browser-suite` | `9993117141bce535e3b22b50d0a488ad9968dee5` |
| `feature/combat-components` | `5028ec2a58b3b26f401c251b6563d1c87a36e533` |
| `feature/combat-portable-contracts` | `afc2777e3b4b0e762c5212120afff48205680a06` |
| `feature/control-responsiveness-spec` | `c6947e7d3d2ce71bc1adcbb63e0bcae13df55435` |
| `feature/cross-hybrid-one` | `a016d987d5272c4aad0cb1ae2cd92b3384f004fb` |
| `feature/cross-keypose-drafts` | `e64efca278687167344f8207d76051ab8c03b955` |
| `feature/crouch-block-integration` | `8352a20110053a5fd50bd67750771ba08be0d6c0` |
| `feature/crouch-block-previews` | `5d8268b2d23bb1312a1a7fd0673a20b65a39f43a` |
| `feature/crouching-kick-previews` | `86787ead80fc34290f8b6726547b99c2af21bcb7` |
| `feature/cutscene-rhythm` | `00ea5318cf53bd0a78a7a99dd52afd3bcaf70c3b` |
| `feature/factory-dependencies-and-publication` | `b0478f02ffaa71c2a5efcd23919b852887f92dd2` |
| `feature/head-hook-previews` | `4957c56cd1df4a4f2ad69b6429d5de5aa3c0033c` |
| `feature/jab-hybrid-gameplay` | `03185a6f72a52340679b151c48d3bf63840962b1` |
| `feature/jab-keypose-preview` | `3c61a15aeb914cb06a79e50beba879f345a86023` |
| `feature/jab-reference-animation` | `66405f622fc416279e0b41d5f496959f4b6b63fd` |
| `feature/jab-reference-runtime` | `8844a3a85a2b3ad9d43149de95724cf2f8ba3688` |
| `feature/jab-video-animation` | `04e602bfc28b450d9e92360bdabd0c55faedb12e` |
| `feature/kick-previews` | `a95e18282615afbf730e2d03318ebf4e51790514` |
| `feature/kick-special-previews` | `633cd547972788b450cb599f8dc56a72493d5c9f` |
| `feature/kick-specials` | `23c444a6a1e0fccf52dd824fb2557acc6f2420df` |
| `feature/kick-specials-ci-budget` | `6bb551dc65407ba60082c96a913ef07e5c0333df` |
| `feature/kick-test-cases` | `786304711b5f8456a33d8dcc892f05845dbdb2b1` |
| `feature/preserve-architecture-audit` | `141cd8710a5015bff348ab6ea18198c70d6030b8` |
| `feature/rear-kick-previews` | `f33bf59ed563de1fdee8e5c80deaa45192be9276` |
| `feature/restore-uppercut-controls` | `c283444f9343cb01de5272cb5c50c80d8c1d2cd9` |
| `feature/special-move-gifs` | `ac15b72c2377e4e619c0291b4091ffafeeca94af` |
| `feature/standing-uppercut` | `a8a716dfd6a981729959631747ff31dfa16fdcfe` |
| `feature/standing-uppercut-previews` | `5ebeecbe7145bf75ccd4bc9f533a95dafd38542d` |
| `feature/stationary-uppercut` | `62c137497c6ec1987f344b1d556e91a7e08d4636` |
| `feature/straight-kicks` | `4a5197faef7be701db630fe7b374b0bee0d36180` |
| `feature/swarm-autonomy` | `8535afa6262c1e2539c0305eb1165c8bc0eb9d2f` |
| `feature/swarm-ci-timeout-20261129` | `636049dc964e79f8c3f016dc5fb8a2c505484a03` |
| `feature/sweep-turn-previews` | `ad89dc0f7bf9b3d6786b75240ad479f2446b3155` |
| `feature/ui-reference-acceptance-20261130` | `1868806ceb7757a6b730b6b3d9e64cfa421800d4` |
| `feature/uppercut-hop-gameplay` | `78653a04b45abe594efcff1c1822f987690d0ca6` |
| `feature/uppercut-hop-preview` | `cb78e7658d0a4289a1c8cbca3e4a34e0cd8861b3` |
| `feature/walk-ci-source-assets` | `fc00e859c7170b9779be33365eb395eb99df8426` |
| `feature/worker-encounter` | `730c1c3ea94e017adfc1277ac237e097ba1cf329` |
| `feature/worker-move-previews` | `404135a6b50b2e6bbacb51e8c44d95124c8bbdeb` |
| `feature/worker-moves-mk3-pressure` | `90c2b31cffe585ef466acf8c98cee4a2ad676a5b` |
| `fix/forgiving-combo-input` | `15335ce2e83e58b677ef694f24cc96ff24373ea3` |
| `fix/jab-redraw-collision` | `e58c8a569507f9eb7da5d56d597bdf70eac81e35` |
