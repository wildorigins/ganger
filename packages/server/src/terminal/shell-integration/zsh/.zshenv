typeset -g GANGER_SHELL_INTEGRATION_DIR="${${(%):-%N}:A:h}"

if [[ -n "${GANGER_ZSH_ZDOTDIR-}" ]]; then
  export ZDOTDIR="${GANGER_ZSH_ZDOTDIR}"
else
  unset ZDOTDIR
fi

if [[ -n "${ZDOTDIR-}" ]]; then
  if [[ -f "${ZDOTDIR}/.zshenv" ]]; then
    source "${ZDOTDIR}/.zshenv"
  fi
elif [[ -f "${HOME}/.zshenv" ]]; then
  source "${HOME}/.zshenv"
fi

source "${GANGER_SHELL_INTEGRATION_DIR}/ganger-integration.zsh"
