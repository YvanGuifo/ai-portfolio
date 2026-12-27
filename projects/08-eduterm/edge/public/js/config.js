// Réglages de la machine : identiques pour l'image, l'étudiant et la vérification.
export const SIZE = { cols: 100, rows: 30 };
export const MACHINE = {
  memory_size: 256 * 1024 * 1024,
  vga_memory_size: 2 * 1024 * 1024,
  uart1: true,
  filesystem: {},
  disable_keyboard: true,
  disable_mouse: true,
  disable_speaker: true,
};
