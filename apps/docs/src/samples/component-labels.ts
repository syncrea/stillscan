const element = document.createElement('stillscan-scanner');

// #region labels
element.labels = {
  hints: { 'hold-still': 'Nicht bewegen' },
  pages: {
    done: 'Fertig',
    title: (count) => (count === 1 ? '1 Seite' : `${count} Seiten`),
  },
};
// #endregion
