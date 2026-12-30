// Attrape une erreur d'affichage : l'outil reste utilisable au lieu de devenir une page blanche.
import React from 'react';

export default class Secours extends React.Component {
  constructor(props) { super(props); this.state = { erreur: null }; }

  static getDerivedStateFromError(erreur) { return { erreur }; }

  componentDidCatch(erreur) { console.error(erreur); this.props.surErreur?.(erreur); }

  // repli : ce que l'on montre à la place ; une fonction reçoit de quoi réessayer.
  render() {
    const { repli = null, children } = this.props;
    if (!this.state.erreur) return children;
    return typeof repli === 'function' ? repli(() => this.setState({ erreur: null })) : repli;
  }
}
