# Месть Боксёра 2

[Открыть сборку в GitHub Pages](https://gorecode.github.io/mu-boxer-2/)

Свежая копия `gorecode/mu-boxer`, ветка `main`, снимок
`89478438de3e9f4b80afb41c0f0473a4556320f3`. История старого репозитория не переносилась.

## Запуск игры

Нужны Node.js 24 или новее и установленный Git LFS. После клонирования
настройте доступ и скачайте готовые WebP; исходные PNG для запуска не нужны.

```bash
GIT_LFS_SKIP_SMUDGE=1 git clone https://github.com/gorecode/mu-boxer-2.git
cd mu-boxer-2
git lfs install --local
git config credential.useHttpPath true
git config credential.https://lfs.77-42-113-122.nip.io/api/gorecode/mu-boxer-2.username mu-boxer-2
git config lfs.https://lfs.77-42-113-122.nip.io/api/gorecode/mu-boxer-2.locksverify false
git lfs pull --include="*.webp" --exclude=""
cd scene-lab
npm ci
npm run dev -- --port 3000
```

При скачивании Git запросит пароль LFS. Главная страница — сама игра: меню, предыстория, новая игра, история с боем и финал открываются на `http://localhost:3000/` (то же самое — `game.html`). Бой: http://localhost:3000/fight.html.
Бой и экраны игры управляются клавиатурой, сенсором и геймпадом в раскладке
Standard с подсказкой под ареной.
Подробнее о управлении и стенде: [scene-lab/README.md](scene-lab/README.md).

## Изображения в Git LFS

PNG в `assets/` и все WebP хранятся на собственном LFS-сервере. `.lfsconfig` содержит
адрес сервера, `.gitattributes` — правила хранения. Пароли в репозиторий не добавляются.

Для скачивания всех изображений, включая исходные PNG, выполните в корне репозитория:

```bash
git lfs install --local
git config credential.useHttpPath true
git config credential.https://lfs.77-42-113-122.nip.io/api/gorecode/mu-boxer-2.username mu-boxer-2
git config lfs.https://lfs.77-42-113-122.nip.io/api/gorecode/mu-boxer-2.locksverify false
git lfs pull
```

Пароль вводится по запросу Git. Для сохранения используйте системное хранилище
учётных данных (например, Git Credential Manager); пароль нужно получить у владельца.
Обычный `git push` отправляет новые LFS-объекты через установленный pre-push hook.
Блокировки файлов сервером не поддерживаются.

В GitHub Actions используются repository secrets `LFS_USERNAME` и `LFS_PASSWORD`.
Проверка LFS скачивает исходный PNG и сверяет SHA-256. Workflow приложения
скачивает WebP из LFS перед сборкой и проверяет, что это изображения, а не указатели.
Для проверки соответствия ходьбы утверждённым кадрам workflow приложения также скачивает четыре PNG из `walk-keypose-preview/frames/`; остальные исходные PNG для сборки не скачиваются. Для CI в PR из fork потребуется отдельно
решить доступ к LFS: repository secrets в такие PR не передаются.

Основной workflow также публикует успешный `main` в GitHub Pages: из собранного
`scene-lab/dist` упаковщик собирает release-пакет без архива предпросмотров
(`public/previews` остаётся в Git/LFS), проверяет его браузерным smoke и
публикует именно этот пакет; содержимое и ревизия — в `release-manifest.json`
на сайте.

## Архитектура и технический аудит

[Результат архитектурного аудита](docs/research/ARCHITECTURE_AUDIT.md):
установленные риски, обоснование решений и исходный исторический срез.

[Компонентная система боя](docs/COMPONENT_SYSTEM.md): реализованные объекты,
владение состоянием, API инструментов, проверки и путь переноса на Unity.

[Контракты переносимого боя](docs/COMBAT_CONTRACTS.md): readonly состояние,
единый ввод, фиксированный шаг, каталог игровых данных и проверки совместимости.

[Настройки игры](docs/SETTINGS.md): единый снимок языка, звука и DEV-хитбоксов,
хранение и операции для будущей интеграции камеры.

## Задачи для роя агентов

`factory-lead` готовит ТЗ и декомпозицию; `agent-task <имя>` выполняет одну задачу,
`agent-task-loop <имя>` разбирает очередь в цикле. Навыки доступны Claude и Codex.
Запуск, захват задач, доступ к issues и срок ограничения GitHub описаны
в [памятке фабрики](docs/AGENT_FACTORY.md).
