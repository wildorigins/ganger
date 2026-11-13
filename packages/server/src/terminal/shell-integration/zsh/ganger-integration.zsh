if [[ -n "${_GANGER_ZSH_INTEGRATION_LOADED-}" ]]; then
  return
fi
typeset -g _GANGER_ZSH_INTEGRATION_LOADED=1

autoload -Uz add-zsh-hook

typeset -g _GANGER_ZSH_COMMAND_ACTIVE=0

function _ganger_osc633() {
  printf '\e]633;%s\a' "$1"
}

function _ganger_precmd() {
  local command_status=$?
  if [[ "$_GANGER_ZSH_COMMAND_ACTIVE" == "1" ]]; then
    _ganger_osc633 "D;${command_status}"
    _GANGER_ZSH_COMMAND_ACTIVE=0
  fi
  printf '\e]2;%s\a' "${PWD/#$HOME/~}"
  _ganger_osc633 "A"
}

function _ganger_preexec() {
  _GANGER_ZSH_COMMAND_ACTIVE=1
  _ganger_osc633 "B"
  _ganger_osc633 "C"
  printf '\e]2;%s\a' "$1"
}

add-zsh-hook precmd _ganger_precmd
add-zsh-hook preexec _ganger_preexec
