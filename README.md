# MediaCatcher — Video & Image Downloader (Manifest V3)

Wtyczka do przeglądarek opartych na Chromium (Google Chrome, Microsoft Edge, Brave, Opera, Vivaldi), która wykrywa i pobiera zdjęcia oraz materiały wideo ze stron internetowych przy użyciu podwójnego silnika: **analizy DOM/Shadow DOM** oraz **pasywnego nasłuchu ruchu sieciowego (`webRequest`)**.

## Możliwości
- **Podwójne wykrywanie (DOM + Sieć):**
  - Skanuje `<img>` (w tym `srcset` — wybiera najwyższą rozdzielczość, `data-src`, `data-original`), `<picture>`, `<video>` (`src`, `<source>`, `poster`), linki `<a>` prowadzące do multimediów, tagi OpenGraph/Twitter oraz CSS `background-image`.
  - Obsługuje otwarty **Shadow DOM** oraz zagnieżdżone ramki (`all_frames: true`).
  - Przechwytuje odpowiedzi HTTP/HTTPS z nagłówkami `video/*` i `image/*` (w tym żądania `206 Partial Content` z `Content-Range` dla odtwarzaczy wideo).
- **Wygodne pobieranie:**
  - Galeria w okienku wtyczki z podglądem, filtrowaniem (`Wszystkie` / `Wideo` / `Zdjęcia`), wyszukiwarką i filtrem minimalnego rozmiaru.
  - Pobieranie pojedyncze i zbiorcze (**Pobierz zaznaczone**).
  - Opcjonalny przycisk **"Pobierz"** pojawiający się po najechaniu myszką na większe zdjęcia lub filmy (izolowany w Shadow DOM, nie psuje stylów strony).
  - Menu kontekstowe (prawy przycisk myszy na zdjęciu lub wideo).
- **Bezpieczeństwo i zgodność:**
  - Brak omijania zabezpieczeń DRM (EME/Widevine) — chronione strumienie są pomijane z czytelnym komunikatem dla użytkownika.
  - Brak wysyłania danych na zewnętrzne serwery — cała analiza odbywa się lokalnie w przeglądarce (`chrome.storage.session` i `chrome.storage.local`).

## Instalacja lokalna (Tryb programisty)
1. Otwórz w Chrome adres `chrome://extensions/` (w Edge: `edge://extensions/`).
2. Włącz **Tryb programisty** (*Developer mode*) w prawym górnym rogu.
3. Kliknij **Załaduj rozpakowane** (*Load unpacked*).
4. Wskaż katalog projektu `video_downloader` (ten, w którym znajduje się plik `manifest.json`).
5. Przypnij ikonę **MediaCatcher** do paska narzędzi.

## Testy
Wymagany Node.js (v20+):
```bash
node --test tests/media-utils.test.mjs
```

## Publikacja w sklepach z rozszerzeniami
Pełna instrukcja krok po kroku znajduje się w pliku [PUBLISHING_GUIDE.md](PUBLISHING_GUIDE.md).
