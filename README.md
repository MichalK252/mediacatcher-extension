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

## Instalacja z GitHub Releases (za darmo, bez Chrome Web Store)
1. Wejdź do zakładki **[Releases](https://github.com/MichalK252/mediacatcher-extension/releases)** i pobierz plik `mediacatcher-v1.0.0.zip`.
2. Rozpakuj pobrane archiwum `.zip` do dowolnego folderu (np. `MediaCatcher`).
3. Otwórz w Chrome adres `chrome://extensions/` (w Edge: `edge://extensions/`, w Brave: `brave://extensions/`).
4. Włącz **Tryb programisty** (*Developer mode*) w prawym górnym rogu.
5. Kliknij **Załaduj rozpakowane** (*Load unpacked*) i wskaż rozpakowany folder (ten z plikiem `manifest.json`).
6. Przypnij ikonę **MediaCatcher** do paska narzędzi.

> **Wskazówka:** Nie usuwaj rozpakowanego folderu po zainstalowaniu — Chrome wczytuje z niego pliki wtyczki.

## Instalacja z kodu źródłowego (dla deweloperów)
1. Sklonuj repozytorium: `git clone https://github.com/MichalK252/mediacatcher-extension.git`
2. Otwórz `chrome://extensions/`, włącz **Tryb programisty**, kliknij **Załaduj rozpakowane** i wskaż sklonowany folder.

## Testy
Wymagany Node.js (v20+):
```bash
node --test tests/media-utils.test.mjs
```

## Publikacja w sklepach z rozszerzeniami
Pełna instrukcja krok po kroku znajduje się w pliku [PUBLISHING_GUIDE.md](PUBLISHING_GUIDE.md).
