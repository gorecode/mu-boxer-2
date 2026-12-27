# Браузерные шарды CI

The full browser suite uses ten shards with two workers each. The 26 December three-worker experiment took longer and exposed timeouts. `scripts/ci/browser-shards.ts` packs project and file pairs by measured duration. Every listed test belongs to one shard. New tests receive a weight of 2.45 seconds until the measurements are refreshed.

## Release validation

Each browser job builds the preview and runs one complete shard.
The parallel `Release validation` job uses the same checkout and asset setup.
It runs `npm run check` once, stages Pages for the candidate SHA and runs the
release smoke. The full verdict requires the release job, all ten shard reports
and the production Versus result. Each matrix job omits design and verification
images and video from checkout. WebP pointer blobs stay present for the LFS
scanner. Hydration downloads the runtime WebP assets and the required animation
reference PNGs. JSON, text and handoff fixtures stay available.
[Worker acceptance and CI profiles](../../../docs/AGENT_FACTORY.md#ci-and-worker-acceptance)

The local `--chunks` and `report` commands can split a shard for diagnosis.

Git aborts an HTTP transfer below 1 KiB/s for 45 seconds so checkout can run
its built-in fetch retries. The checkout step has a six-minute cap within the
unchanged 35-minute browser job budget. [Stalled fetch before the fix](https://github.com/gorecode/mu-boxer-2/actions/runs/51947328446/job/160611195519)

Classification, contract verdict and the two LFS workflows use sparse checkout.
The LFS gate still scans the complete candidate diff and fetches changed Git
blobs on demand. The connectivity probe reads its LFS pointer directly,
downloads that object and verifies its checksum. [LFS checkout timeout before sparse checkout](https://github.com/gorecode/mu-boxer-2/actions/runs/51951778788/job/160645473306)

Прогон падает, если список пуст, строка списка не разобрана, id повторяется, нет проекта `desktop` или `mobile`, шард пустой, номер шарда неверный, манифест повреждён или фильтр файлов не совпал со списком. Скорость не является порогом: нет правила «медленнее +10%». Отчёт шарда — `test-results/browser-shard-report.json`, подробные результаты — `test-results/browser-test-results.json`. Оба файла забирает артефакт `browser-shard-report-<n>` на успехе и падении; при падении дополнительно сохраняется весь `test-results` с трассами и скриншотами.

Локально запускайте затронутые сценарии через `npm run test:browser -- tests/<file>.spec.ts`. Playwright записывает трассы в GitHub Actions при первом повторе упавшего теста. Для локальной диагностики одного сценария используйте `npm run test:browser -- tests/<file>.spec.ts --project=desktop --grep '<scenario>' --trace on`.

Проверить раскладку без прогона можно командой `node scripts/ci/browser-shards.ts plan --all --shards 10 --workers 2`.

## Результаты отдельных тестов и сводка

`browser-test-results.json` содержит стабильные id `[project] file › title`, статус Playwright (`expected`/`unexpected`/`flaky`/`skipped`), все попытки с длительностями, `retry`, `workerIndex`/`parallelIndex`, SHA/run/shard metadata, список ожидаемых тестов шарда и пропущенные/лишние id. `summary` отдельно считает passed/flaky/failed/skipped/retries; ретраи и skipped не входят в passed. Job summary каждого шарда показывает wall/test-time (test-time — сумма всех попыток), топ дорогих сценариев, полноту и число fallback/stale весов.

## Проверка раскладки 26.12.2026

The pilot used two successful runs with the same 3,524-test catalog. Its
starting map lacked weights for 1,105 IDs. Before adding the seventh shard,
the pilot checked the new assignment in a third run and kept its timings
out of the map used for that check.
[PR baseline](https://github.com/gorecode/mu-boxer-2/actions/runs/51924921240) ·
[Main baseline](https://github.com/gorecode/mu-boxer-2/actions/runs/51929293078)

In replays, using one run's timings to plan the other reduced the heaviest
shard from 3,653 to 3,088 test-seconds and from 3,593 to 2,795 test-seconds,
respectively. These sums measure assigned work. Runner speed and queue wait
still affect the elapsed workflow time.

The six-shard validation passed with the refreshed map and a 34:03 job on the
slowest shard. Repacking its recorded test durations across seven shards
reduces the largest assignment from 3,670 to 2,658 test-seconds. The same
replay reduces the largest assignment in both source runs from roughly
2,900 to roughly 2,600 test-seconds.
[Six-shard validation](https://github.com/gorecode/mu-boxer-2/actions/runs/51941589984)

Текущая карта на 3550 тестов пришла из `d0fa9105`. В ней учтены успешные
шардовые отчёты прогонов 51915684358 (шарды 1–5), 51911046821 (2–6),
51920367661 (2, 4, 5, 6), 51916868561 (все шесть), 51921379541 (1–4),
51924921240 (все шесть) и 51935106326 (все шесть). 1314 тестов получили вес 0,
поскольку во всех доступных отчётах они были пропущены.

## Обновление browser-timings.json

Вес теста в одном чистом прогоне — длительность последней не-skipped попытки; итоговый вес — медиана по нескольким сопоставимым прогонам. Skipped во всех прогонах даёт 0 (тест ни разу не измерен), отсутствующий в карте новый тест получает `fallbackMs` и всё равно запускается. Для baseline принимаются только успешные отчёты, покрывающие все шарды одного run ровно по одному разу, с совпадающим набором тестов; неполный, упавший, повреждённый или несопоставимый отчёт отклоняется.

```bash
# любые полные прогоны одного и того же набора тестов; отчёты скачиваются из CI
gh run download <run-id> --repo gorecode/mu-boxer-2 \
  --pattern 'browser-shard-report-*' --dir /tmp/browser-reports
node scripts/ci/browser-timings.ts update \
  --reports /tmp/browser-reports/browser-shard-report-*/browser-test-results.json \
  --check          # проверить без записи; убрать --check, чтобы обновить файл
```

По умолчанию команда сверяет id с текущим `playwright test --list`; `--list <file>` принимает сохранённый список. `--out <path>` выбирает манифест, `--fallback-ms N` меняет fallback. Отчёт команды печатает ссылки на run, число измеренных/нулевых/fallback/stale тестов и оценку раскладки до/после на одном и том же векторе длительностей.

Карту пересобирают после изменений состава или стоимости браузерного набора:
добавления, удаления или переименования spec/тестов, заметных изменений
тестового рантайма или рендера и перед новым решением о раскладке шардов.
База 16.12.2026 собрана на четырёх шардах и служит контролем пилота #853;
вес теста не зависит от раскладки, поэтому карта остаётся пригодной после
перехода на шесть шардов. Снова её собирают после изменений стоимости
сценариев (в частности, #854/#855) или новых spec, а также когда в сводках
появились ненулевые fallback/stale. Для новой базы нужны три полных зелёных
прогона одного состава (desktop+mobile, одинаковое число шардов и воркеров); если каталог
изменился, прогоны собирают на закреплённой ревизии через `workflow_dispatch`
и отдельно фиксируют изменение каталога.

Рост fallback виден в существующих сводках. Каждый браузерный job печатает в
job summary строку `timings: N planned tests use fallbackMs, M stale ids ...`;
в `browser-shard-report.json` это `fallbackTests` и `staleTimings`, в
`browser-test-results.json` — `plan.fallbackTests`, `plan.staleTimings` и
`plan.staleTimingIds`. Итог прогона по fallback — сумма `fallbackTests`
всех шардов (`staleTimings` — общий счётчик карты, он повторяется в каждом
шарде). Локально `node scripts/ci/browser-timings.ts update --reports ... --check`
печатает новые id без измерения (`listed without a sample (fallback)`) и stale id
отчётов, а `node scripts/ci/browser-shards.ts plan --all --shards 7 --workers 2`
— итоговые `fallback` и `stale timings`. Ненулевой fallback на текущей ревизии
означает новые или переименованные id после даты базы; ненулевой stale — id
карты, которых больше нет в живом списке.

## База 16.12.2026, issue #852

Карта пересобрана `browser-timings.ts update` по трём полным успешным прогонам
одного состава — 2120 тестов в 190 файлах, проекты desktop и mobile (по 1060),
4 шарда, 2 воркера. Все три прогона относятся к дереву `d6714a75`:
[49798965155](https://github.com/gorecode/mu-boxer-2/actions/runs/49798965155)
(PR #849, merge-ref `df19cd73`, повтор после неудачного шарда — итоговые отчёты
всех четырёх шардов зелёные), [49809814503](https://github.com/gorecode/mu-boxer-2/actions/runs/49809814503)
(push main `04ffacd9`) и [49810957411](https://github.com/gorecode/mu-boxer-2/actions/runs/49810957411)
(workflow_dispatch на claim-коммите `1fc3efe3` ветки `feature/agent-issue-852`).
В каждом прогоне четыре отчёта покрывают все 2120 id ровно по одному разу:
missing/extra = 0, failed = 0; 1–2 flaky-теста с ретраями учтены последней
не-skipped попыткой.

| Run | Событие | SHA | Шард 1 | Шард 2 | Шард 3 | Шард 4 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| [49798965155](https://github.com/gorecode/mu-boxer-2/actions/runs/49798965155) | pull_request #849 | `df19cd73` | 27:13 | 15:47 | 18:56 | 15:22 |
| [49809814503](https://github.com/gorecode/mu-boxer-2/actions/runs/49809814503) | push main | `04ffacd9` | 21:22 | 23:54 | 21:01 | 17:23 |
| [49810957411](https://github.com/gorecode/mu-boxer-2/actions/runs/49810957411) | dispatch | `1fc3efe3` | 28:38 | 18:13 | 20:25 | 16:52 |

Wall шарда — job wall; фактические длительности workflow — 56:17 (повтор),
25:48 и 30:49 включая подготовку и verdict. Медианы по шардам: test-time (сумма
всех попыток) 2759 / 1842 / 2207 / 1767 с, playwright wall — 1403 / 958 / 1121 /
908 с. Фактическое wall-время зависит от раннера и указано отдельно от
тест-секунд.

Старая карта от 03.12 покрывала 913 из 2120 живых id: 8 записей были stale, а
1207 тестов (56.9%) шли через `fallbackMs`. Новая карта: 2120 записей, 1494 с
ненулевым медианным весом и 626 всегда-skipped с весом 0, fallback 0, stale 0;
`fallbackMs` = 2450 для будущих новых id сохранён. Оценка
`browser-timings.ts update` на одном списке из 2120 тестов: старые веса давали
806 с estimated wall на шард, новые — 1042–1043 с; расхождение показывает, что
старые веса занижали реальную стоимость.

На фактических векторах длительностей трёх исходных прогонов (последняя
не-skipped попытка каждого теста, максимум суммы по шарду до деления на двух
воркеров) старые и новые веса дают:

| Вектор | Старый max assigned test-s | Новый max assigned test-s | Снижение |
| --- | ---: | ---: | ---: |
| 49798965155 | 2720.6 | 1979.5 | 27.2% |
| 49809814503 | 2516.5 | 2194.5 | 12.8% |
| 49810957411 | 2885.9 | 2168.2 | 24.9% |

Эти три прогона входят в медианы, поэтому сравнение на них не независимое;
отдельный проверочный прогон кандидата и его фактическое CI wall приведены в
issue #852. Для пилота #853 эта база является контрольной.

## Пилот #853: переход на шесть шардов (16.12.2026)

На закреплённой ревизии `b935e237` (та же карта #852, те же 2120 тестов
desktop 1060 + mobile 1060, 2 воркера на шард) выполнено по два сопоставимых
прогона на 4 и 6 шардах через временный `workflow_dispatch`-вход:

| Волна | 4 шарда | 6 шардов |
| --- | --- | --- |
| 1 | [49826699999](https://github.com/gorecode/mu-boxer-2/actions/runs/49826699999): workflow 28:19, критический browser step 25:05, runner-min 99.23 | [49826706688](https://github.com/gorecode/mu-boxer-2/actions/runs/49826706688): workflow 21:25, критический browser step 16:34, runner-min 99.18 |
| 2 | [49833498299](https://github.com/gorecode/mu-boxer-2/actions/runs/49833498299): workflow 28:01, критический browser step 23:54, runner-min 101.40 | [49833504091](https://github.com/gorecode/mu-boxer-2/actions/runs/49833504091): workflow 20:02, критический browser step 15:33, runner-min 94.77 |

Медианы: критический browser step **24:29.5 → 16:03.5 (−34.4%)**,
критический check job **26:41.5 → 19:06.0 (−28.4%)**, весь workflow
**28:10 → 20:43.5 (−26.4%)**. Очередь раннеров в пилоте не выросла
(максимум 10 с против 7.5 с в медиане); два дополнительных job setup стоят
около +4.4 runner-минуты на workflow, но в этих прогонах суммарные
runner-минуты шести шардов оказались даже немного ниже из-за разброса
скорости раннеров (суммарный testMs 6-шардовых прогонов был на 7–12% ниже).
Во всех четырёх прогонах 4/6 отчётов покрывают все 2120 id ровно по одному
разу (desktop 1060 + mobile 1060, fallback 0, stale 0, failed/missing/extra 0),
а Versus-результат привязан к `b935e237` и лежит в шарде 2. Оба плеча одной
волны шли на одном SHA, поэтому `Contract verdict` отверг дубли имён
`check (n)` между несколькими workflow-прогонами на этом SHA (все browser-jobs
при этом зелёные); одиночный PR-прогон проверяет зелёный verdict на уникальном
SHA. Полный отчёт и обоснование:
[`docs/design/issue-853/README.md`](../../../docs/design/issue-853/README.md).
Пилот показал выигрыш выше цели 20%, поэтому матрица, планировщик
(`CI_SHARDS = 6`), обязательные имена проверок, отчёты и verdict
(`SHARD_COUNT = 6`, проверка `run.shards`/`run.shard` у Versus-результата)
переведены на шесть шардов; веса карты от раскладки не зависят.

## База 03.12.2026, PR #218

Карта пересобрана командой обновления по трём полным прогонам одного состава —
920 тестов в 85 файлах, проекты desktop и mobile, 4 шарда, 2 воркера. Состав
зафиксирован на main `d74263b0` и его копии с пустым claim-коммитом `2058458f`
(набор тестов идентичен): один прогон push в main и два workflow_dispatch на
ветке исполнителя. Каждый прогон покрывал все шарды ровно по одному разу;
missing/extra = 0, упавших отчётов нет. В этот SHA уже входят перебалансировки
#87/#97, отчёты и тайминги #99/#114, облегчённый рендер #96/#111 и волна
полировки #200–#211.

| Run | Событие | SHA | Шард 1 | Шард 2 | Шард 3 | Шард 4 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| [47041628879](https://github.com/gorecode/mu-boxer-2/actions/runs/47041628879) | push main | `d74263b0` | 13:00 | 6:54 | 8:00 | 10:45 |
| [47042150105](https://github.com/gorecode/mu-boxer-2/actions/runs/47042150105) | dispatch | `2058458f` | 11:22 | 6:51 | 10:41 | 7:42 |
| [47043592657](https://github.com/gorecode/mu-boxer-2/actions/runs/47043592657) | dispatch | `2058458f` | 9:40 | 6:49 | 9:16 | 8:52 |

Медианы job wall по шардам — 11:22 / 6:51 / 9:16 / 8:52, критический шард
1–4 раза за три прогона уходил в 13:00 при 6:49 у самого быстрого. Медианы
test-time (сумма всех попыток) — 1199 / 656 / 922 / 852 с, playwright wall —
618 / 346 / 478 / 449 с. Одинаковый состав на разных раннерах расходится до
1,9×; медианы сглаживают разброс, но не устраняют его.

Старая карта от 30.11 покрывала 640 из 920 живых id: 356 тестов шли через
`fallbackMs`, а 76 id карты вообще не существовали в живом списке. Обновление
по медианам трёх прогонов дало 920 измеренных весов, 134 всегда-skipped теста
с весом 0, fallback 0, stale 0.

На одном и том же измеренном векторе оценка раскладки: старые веса обещали
282 с wall на каждый шард, но фактические прогоны старой раскладки давали
playwright wall до 689 с — заниженные веса делали балансировку фиктивной.
Новая карта балансирует на тех же медианах 898 с теста / 449 с wall на каждый
шард; медианная критическая playwright wall падает с 618 с до 449 с.

Candidate CI (прогон [47045193766](https://github.com/gorecode/mu-boxer-2/actions/runs/47045193766)
merge-коммита `38cec62a` с main #217): fallback 0, stale 0, missing/extra 0,
flaky 0; playwright wall 356/624/619/473 с, job wall 6:59 / 11:02 / 11:05 /
8:33 против медианы 11:22 и максимума 13:00 старой базы. Одиночный прогон не
доказывает процент на раннере: разброс машин между job одного состава доходит
до 1,9×, поэтому проверяемые результаты — устранение fallback/stale и баланс
тест-секунд на измеренном векторе, а не обещанное wall-время. Для повторного
обновления достаточно той же команды `browser-timings.ts update` и этой
записи; новая автоматизация не нужна.

## База 30.11.2026, PR #114

Карта пересобрана командой обновления по трём полным прогонам одного набора — 652 теста, проекты desktop и mobile, 4 шарда, 2 воркера. Каждый прогон покрывал все шарды ровно по одному разу; неполных, упавших и лишних тестов нет.

| Run | Событие | SHA | Шард 1 | Шард 2 | Шард 3 | Шард 4 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| [46405848159](https://github.com/gorecode/mu-boxer-2/actions/runs/46405848159) | PR merge | `4f5f5c7` | 5:41 | 5:38 | 5:19 | 8:03 |
| [46407608561](https://github.com/gorecode/mu-boxer-2/actions/runs/46407608561) | dispatch | `b674f21` | 6:11 | 7:38 | 8:05 | 5:34 |
| [46407927661](https://github.com/gorecode/mu-boxer-2/actions/runs/46407927661) | PR merge | `f1841405` | 7:20 | 4:58 | 7:14 | 7:25 |

Wall шарда — наблюдаемое время job; разброс между прогонами достигает 1,5× и не является свойством весов. Test-time (сумма всех попыток) в тех же прогонах: 658/639/608/939 с, 714/891/935/645 с, 855/568/834/866 с.

На одном и том же измеренном векторе из 652 тестов оценка раскладки: было 374,3/374,2/374,3/374,3 с wall (38 новых тестов шли через `fallbackMs`) — стало 371,3/371,1/371,3/371,2 с, fallback 0, stale 0. Это оценка по тест-секундам, а не обещание процента на раннере. У 571 общего измеренного теста обновились веса: медиана отношения 1,05, p10/p90 — 1,43/0,52; 38 новых id получили измеренный вес. 44 теста, которые во всех прогонах skipped, остались с весом 0.

## Предыдущая база, прогон 46342395308

Набор PR #83, SHA `1cbdf9163ef09462ad9310fe70183928fc53f0a9` (тот же состав, что main `4c72b3f`). 614 тестов, проекты desktop и mobile, 2 воркера. Четыре прогона 30.11 дали медианы для карты; шард в них уже не совпадал, поэтому колонка «как сейчас» — назначение именно этого прогона.

| Шард | Тесты | Тест-секунды этого прогона | Job wall |
| --- | ---: | ---: | ---: |
| 1 | 154 | 878.5 | 8 мин 31 с |
| 2 | 165 | 827.5 | 7 мин 59 с |
| 3 | 142 | 490.7 | 5 мин 00 с |
| 4 | 153 | 460.5 | 4 мин 43 с |

На тех же медианах критический шард оценивается в 478 с wall, после раскладки — около 363 с у всех четырёх (суммы 723–726 с). Это оценка на одном векторе длительностей, не обещание процента на раннере: разброс машин в #72 доходил до 1,8×. Сравнение кандидата — по тест-секундам шардов из отчётов PR, а не по одному удачному job.

Подготовка (LFS, `npm ci`, `npm run check`) в этом прогоне занимает меньшую часть job: разница шардов — это тесты.

## Лимиты 30 с

По максимуму четырёх прогонов на 2 воркерах подняты до 60 с файлы, где тест на дефолтном лимите имел max ≥ 20 с (запас < 1,5×):

| Файл | Тест | max |
| --- | --- | ---: |
| `crouching-kicks.spec.ts` | touch shortcuts deal low damage once, low guard blocks, and editor previews both contacts | 24.4 с mobile / 23.5 с desktop |
| `training-snapshot.spec.ts` | a moment file survives a reload | 21.3 с desktop |
| `side-swap.spec.ts` | the production pad adapter performs the throw after the swap; heel slide throws the worker over | 20.4 с / 20.2 с desktop |

Проверенные и оставленные на своём лимите, потому что max на этих прогонах даёт запас больше 1,5×: `straight-kicks` lead/rear (16.8 с), `fight-guard` crouching uppercut (17.2 с), `worker-specials` actual CPU approaches (19.4 с), `kick-specials` heelSlide/doublePiston (18.9 с). Уже повышенные лимиты (`fight`, `boxer-arsenal`, `fight-ending`, `combat-bots`, lighting, game-page) не раздувались.
