# Как опубликовать на GitHub

Пошаговая инструкция. Займёт 5–10 минут.

---

## Что понадобится

1. **Аккаунт GitHub** — [регистрация](https://github.com/signup) бесплатная
2. **Репозиторий уже подготовлен** — лежит в папке `repo/`
3. **Git установлен** — проверено, версия 2.53.0

---

## Шаг 1. Создайте репозиторий на GitHub

1. Откройте [github.com/new](https://github.com/new)
2. Заполните:

| Поле | Значение |
|---|---|
| **Repository name** | `lmstudio-ru` |
| **Description** | `Полная русификация интерфейса LM Studio — одним двойным кликом` |
| **Public / Private** | **Public** (нужно для бесплатных Actions и поиска) |

3. **Не ставьте** галочки «Add a README file», «Add .gitignore», «Choose a license» —
   все эти файлы уже готовы
4. Нажмите **Create repository**

После создания вы увидите страницу с командами. Они нам понадобятся.

---

## Шаг 2. Замените плейсхолдеры

В файлах остались заглушки `ВАШ_ЛОГИН` — замените на свой ник.

```powershell
cd C:\Users\KATRUSYA\Documents\deepseek-harness\default-workspace\lmstudio-ru\repo

# Замените на свой логин
$login = "ваш-логин"

(Get-Content README.md -Raw) -replace 'ВАШ_ЛОГИН', $login | Set-Content README.md -Encoding UTF8
(Get-Content .github\ISSUE_TEMPLATE\bug_report.yml -Raw) -replace 'ВАШ_ЛОГИН', $login | Set-Content .github\ISSUE_TEMPLATE\bug_report.yml -Encoding UTF8
```

Также замените ссылку на Boosty в README, если хотите принимать донаты:

```powershell
(Get-Content README.md -Raw) -replace 'https://boosty.to/ВАШ_ЛОГИН', 'https://boosty.to/ваш-boosty' | Set-Content README.md -Encoding UTF8
```

---

## Шаг 3. Инициализируйте git и загрузите

```powershell
cd C:\Users\KATRUSYA\Documents\deepseek-harness\default-workspace\lmstudio-ru\repo

git init
git add .
git commit -m "Русификатор LM Studio 0.4.29"
git branch -M main
git remote add origin https://github.com/ВАШ_ЛОГИН/lmstudio-ru.git
git push -u origin main
```

При `git push` Git попросит авторизацию.

### Авторизация

GitHub больше не принимает пароль от аккаунта. Нужен **Personal Access Token**:

1. Откройте [github.com/settings/tokens](https://github.com/settings/tokens)
2. **Generate new token** → **Generate new token (classic)**
3. Note: `lmstudio-ru`
4. Expiration: `90 days` (или больше)
5. Scopes: поставьте галочку **`repo`** (полный доступ к репозиториям)
6. **Generate token** — скопируйте его (показывается один раз!)

При запросе:
- **Username:** ваш логин GitHub
- **Password:** вставьте **токен** (не пароль)

Чтобы не вводить каждый раз:

```powershell
git config --global credential.helper manager
```

---

## Шаг 4. Создайте релиз с файлами

Файлы `install-ru.cmd` и `rusi-lmstudio.js` лучше отдавать через **Releases**,
а не из репозитория — так удобнее скачивать.

1. Откройте `https://github.com/ВАШ_ЛОГИН/lmstudio-ru/releases/new`
2. Заполните:

| Поле | Значение |
|---|---|
| **Choose a tag** | `v0.4.29` → Create new tag |
| **Release title** | `Русификатор LM Studio 0.4.29` |
| **Description** | см. ниже |

3. **Attach binaries** — прикрепите два файла из папки `repo/`:
   - `install-ru.cmd`
   - `rusi-lmstudio.js`

4. **Publish release**

### Описание релиза (скопируйте)

```markdown
## Русификатор LM Studio 0.4.29

Полная русификация интерфейса. 2 979 строк переведено,
242 ключа локализации восстановлено.

### Установка

1. Скачайте `install-ru.cmd` и `rusi-lmstudio.js`
2. Положите в одну папку
3. Двойной клик по `install-ru.cmd`

Требуется [Node.js](https://nodejs.org) — если его нет, установщик
сам сообщит.

### Управление

- `install-ru.cmd --check` — проверить состояние
- `install-ru.cmd --restore` — вернуть оригинал

### После обновления LM Studio

Обновление затирает русификацию. Просто запустите `install-ru.cmd` снова.
```

---

## Шаг 5. Настройте репозиторий

Откройте **Settings** репозитория и пройдитесь по пунктам:

| Раздел | Что сделать |
|---|---|
| **General → About** | Description: `Полная русификация интерфейса LM Studio в один клик` |
| **General → About → Topics** | Добавьте: `lmstudio`, `localization`, `russian`, `i18n`, `llm`, `windows` |
| **General → Features** | Оставьте Issues включёнными, Wiki можно выключить |
| **Pages** | Не нужен — README и так на главной |

### About справа на главной

После заполнения Description и Topics справа появится блок с описанием
и тегами — это сильно помогает в поиске GitHub.

---

## Проверка

Откройте `https://github.com/ВАШ_ЛОГИН/lmstudio-ru` — должно быть:

- ✅ README с двумя скриншотами рядом
- ✅ Ссылка на релиз справа
- ✅ Описание и теги справа
- ✅ Issues включены

---

## Что публикуется, а что нет

В репозитории **только ваши файлы**:

| Файл | Размер | Что это |
|---|---|---|
| `install-ru.cmd` | 2 КБ | Установщик |
| `rusi-lmstudio.js` | 764 КБ | Движок со встроенными данными |
| `src/rusi-lmstudio.js` | 46 КБ | Исходный шаблон |
| `src/data.json` | 681 КБ | Данные: 3 741 перевод, 5 003 блок-листа |
| `src/*.cjs` | 7 КБ | Сборка |
| `README.md`, `LICENSE`, `.gitignore` | | Документация |
| `docs/before.jpg`, `docs/after.jpg` | 202 КБ | Скриншоты |

**Не публикуется** (исключено в `.gitignore`):

- Копии бандлов LM Studio (374 МБ проприетарного кода)
- Рабочие данные и диагностика
- Резервные копии

Это важно: публикация бандлов LM Studio нарушила бы их права.

---

## Если что-то пошло не так

### `git push` просит пароль и отклоняет

Используйте Personal Access Token вместо пароля (см. Шаг 3).

### `error: remote origin already exists`

```powershell
git remote set-url origin https://github.com/ВАШ_ЛОГИН/lmstudio-ru.git
```

### Файлы не попадают в репозиторий

Проверьте, что они не исключены:

```powershell
git check-ignore -v имя_файла
```

### Нужно изменить README после публикации

```powershell
git add README.md
git commit -m "Обновил README"
git push
```

---

## Для macOS / Linux

Всё то же самое, но команды в терминале:

```bash
cd ~/lmstudio-ru/repo
git init
git add .
git commit -m "Русификатор LM Studio 0.4.29"
git branch -M main
git remote add origin https://github.com/ВАШ_ЛОГИН/lmstudio-ru.git
git push -u origin main
```

---

## Готово

После публикации ссылку можно давать кому угодно:

```
https://github.com/ВАШ_ЛОГИН/lmstudio-ru
```

Люди скачивают два файла из Releases, запускают `.cmd` — и у них русский
интерфейс.