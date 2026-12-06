# JP Write — Персональний тренажер письма (PWA)

Темний мінімалістичний вебдодаток для тренування письма хірагани, катакани та канджі з уроків із перевіркою порядку й напрямку рисок (KanjiVG), інтервальним повторенням (SRS) та синхронізацією прогресу через GitHub.

---

## Швидкий старт за 2 хвилини (GitHub Pages + Sync)

### 1. Створіть репозиторій `jp-write` на GitHub
1. Відкрийте [github.com/new](https://github.com/new).
2. Назва репозиторію: **`jp-write`** (публічний — щоб працював безкоштовний GitHub Pages).
3. Натисніть **Create repository**.
4. Запуште вміст папки `jp-write/` у цей репозиторій:
   ```bash
   cd jp-write
   git init
   git branch -M main
   git add .
   git commit -m "Initial JP Write"
   git remote add origin https://github.com/<ваш-логін>/jp-write.git
   git push -u origin main
   ```

### 2. Увімкніть GitHub Pages
1. У репозиторії `jp-write` відкрийте **Settings → Pages**.
2. У блоці **Build and deployment**:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main` / `/ (root)`
3. Натисніть **Save**. Через 1–2 хвилини додаток відкриється за адресою:
   `https://<ваш-логін>.github.io/jp-write/`
4. На телефоні відкрийте це посилання в браузері й оберіть **«Додати на головний екран»** (PWA працює навіть офлайн).

### 3. Створіть Fine-grained Personal Access Token (для синхронізації між телефоном і ПК)
1. Відкрийте **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Вкажіть назву (наприклад, `jp-write-sync`) та термін дії.
3. У розділі **Repository access** оберіть **Only select repositories** → виберіть **лише `jp-write`**.
4. У розділі **Permissions → Repository permissions** надайте лише:
   - **Contents**: `Read and write`
5. Натисніть **Generate token** і скопіюйте токен (`github_pat_...`).
6. У додатку `JP Write` натисніть **⚙ Налаштування**, введіть:
   - **Репозиторій**: `<ваш-логін>/jp-write`
   - **Гілка**: `main`
   - **Token**: вставлений токен
   і натисніть **«Зберегти і синхронізувати»**.

> Токен зберігається лише локально у `localStorage` вашого браузера і нікуди не передається, окрім офіційного GitHub API.

---

## Оновлення колоди після уроків

Після проходження нових канджі або слів із Сенсеєм запустіть у корені проєкту:

```bash
python tools/jp_write_sync.py export
python tools/jp_write_sync.py push
```

Щоб Сенсей побачив ваші слабкі знаки для наступного уроку:

```bash
python tools/jp_write_sync.py pull-stats --git
```
