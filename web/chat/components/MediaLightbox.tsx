import { useEffect } from "react";
import { createPortal } from "react-dom";
import { IconClose } from "../../semi/index.ts";
import { useI18n } from "../../i18n/index.ts";

export function MediaLightbox({
  src,
  alt,
  onClose,
}: {
  src: string | null;
  alt?: string;
  onClose: () => void;
}): React.ReactPortal | null {
  const { t } = useI18n();

  useEffect(() => {
    if (!src) return undefined;
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [src, onClose]);

  if (!src) return null;

  return createPortal(
    <div
      className="ds-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={alt || t("图片预览")}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="ds-lightbox-bar">
        <span className="ds-lightbox-caption">{alt || t("图片预览")}</span>
        <div className="ds-lightbox-actions">
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            className="ds-lightbox-link"
          >
            {t("新标签打开")}
          </a>
          <button
            type="button"
            className="ds-lightbox-close"
            aria-label={t("关闭预览")}
            onClick={onClose}
          >
            <IconClose size="default" />
          </button>
        </div>
      </div>
      <img className="ds-lightbox-img" src={src} alt={alt || ""} />
    </div>,
    document.body
  );
}
