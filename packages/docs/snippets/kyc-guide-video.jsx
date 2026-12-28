export const KycGuideVideo = () => {
  const base = "https://7zpb8mvsjrl8eiu9.public.blob.vercel-storage.com/videos/kyc-guide-v1";
  const ref = useRef(null);

  // Mintlify drops <track> from MDX and JSX, so the subtitles are added in the browser.
  useEffect(() => {
    const video = ref.current;
    if (!video || video.querySelector("track")) return;
    const languages = {
      en: "English",
      fr: "Français",
      de: "Deutsch",
      es: "Español",
      "pt-BR": "Português (Brasil)",
      ja: "日本語",
      ko: "한국어",
      zh: "简体中文",
    };
    const browser = navigator.language.toLowerCase();
    const traditional = /^zh-(tw|hk|mo|hant)/.test(browser);
    const match =
      !traditional &&
      Object.keys(languages).find((code) => code.slice(0, 2) === browser.split("-")[0]);
    const selected = match || "en";
    Object.entries(languages).forEach(([code, label]) => {
      const track = document.createElement("track");
      track.kind = "captions";
      track.srclang = code;
      track.label = label;
      track.src = `${base}.${code}.vtt`;
      track.default = code === selected;
      video.append(track);
    });

    // Browsers pick a track on their own after insertion (Chrome can turn on a second
    // one, Safari none), so set the choice once that has run.
    const showSelected = () => {
      Array.from(video.textTracks).forEach((track) => {
        track.mode = track.language === selected ? "showing" : "disabled";
      });
    };
    const timer = setTimeout(showSelected, 300);
    return () => clearTimeout(timer);
  }, []);

  return (
    <video
      ref={ref}
      controls
      playsInline
      preload="metadata"
      crossOrigin="anonymous"
      aria-label="How to pass the ID check on CREEM"
      style={{ width: "100%", aspectRatio: "16 / 9" }}
    >
      <source src={`${base}.mp4`} type="video/mp4" />
    </video>
  );
};
