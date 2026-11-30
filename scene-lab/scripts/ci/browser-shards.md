# Браузерные шарды CI

Четыре шарда и два воркера сохраняются. `scripts/ci/browser-shards.ts` не пользуется счётным `--shard`: перед прогоном читает `playwright test --list` и отдаёт каждому шарду свой набор файлов по проектам. Веса — медиана миллисекунд из `browser-timings.json`. Теста нет в карте — он всё равно запускается с `fallbackMs` (сейчас 2450) и попадает ровно в один шард. Карта не может исключить spec.

Прогон падает, если список пуст, строка списка не разобрана, id повторяется, нет проекта `desktop` или `mobile`, шард пустой, номер шарда неверный, манифест повреждён или фильтр файлов не совпал со списком. Скорость не является порогом: нет правила «медленнее +10%». Отчёт шарда — `test-results/browser-shard-report.json`, его забирает артефакт `browser-shard-report-<n>`.

Локально по-прежнему `npm run test:browser` без шарда. Проверить раскладку без прогона: `node scripts/ci/browser-shards.ts plan --all --shards 4 --workers 2`.

## База, прогон 46342395308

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
