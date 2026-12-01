import React, { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { createPortal } from 'react-dom';
import BreakWhatsAppSendPanel from './BreakWhatsAppSendPanel';
import { lockPageScroll } from '../../../utils/lockPageScroll';

function WhatsAppIcon({ className = 'h-5 w-5' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      className={`shrink-0 fill-current ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.435 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 6.165L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

WhatsAppIcon.propTypes = {
  className: PropTypes.string,
};

/**
 * Toolbar WhatsApp send control for Breaks — same portal-modal pattern as rota.
 */
export default function BreakWhatsAppSendButton({
  breakDate,
  shiftType,
  location,
  disabled = false,
  className = '',
}) {
  const [showModal, setShowModal] = useState(false);

  const openModal = () => {
    if (disabled) return;
    setShowModal(true);
  };
  const closeModal = () => setShowModal(false);

  useEffect(() => {
    if (!showModal) return undefined;
    return lockPageScroll();
  }, [showModal]);

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        disabled={disabled}
        className={className || 'admin-btn min-h-11 shrink-0 gap-2 !px-3 !text-sm'}
        title={disabled ? 'Pick one location to send break times' : 'Send break times on WhatsApp'}
        aria-label="Send break times on WhatsApp"
      >
        <WhatsAppIcon className="h-5 w-5" />
        <span>Send on WhatsApp</span>
      </button>

      {showModal && createPortal(
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center overflow-hidden overscroll-none bg-rota-modal-overlay p-4"
          onWheel={(e) => {
            if (e.target === e.currentTarget) e.preventDefault();
          }}
        >
          <div className="relative mx-auto my-auto max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-xl border border-rota-modal-border bg-rota-modal-bg shadow-2xl">
            <div className="absolute right-4 top-4 z-10">
              <button
                type="button"
                onClick={closeModal}
                className="text-rota-text-muted transition hover:text-rota-text-primary focus:outline-none"
                aria-label="Close"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="p-4 sm:p-6">
              <BreakWhatsAppSendPanel
                breakDate={breakDate}
                shiftType={shiftType}
                location={location}
              />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

BreakWhatsAppSendButton.propTypes = {
  breakDate: PropTypes.string.isRequired,
  shiftType: PropTypes.string.isRequired,
  location: PropTypes.string.isRequired,
  disabled: PropTypes.bool,
  className: PropTypes.string,
};
