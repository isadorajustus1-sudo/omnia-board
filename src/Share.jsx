import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { lerErro } from './Auth'

const DOMINIO = '@omniamarketing.com.br'
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Compartilhar um quadro por e-mail, inclusive com gente de fora da Omnia.
 *
 * O convite fica em `board_invites` (por e-mail, porque quem é de fora ainda
 * não tem conta). Quem grava o convite e manda o e-mail é a edge function
 * `board-access` com `acao: 'convidar'`: ela confere que quem convida é da
 * equipe e tem acesso ao quadro. Remover é direto na tabela (o RLS confere).
 *
 * `restricted` decide se a equipe toda vê o quadro ou só os convidados. Só
 * quem criou o quadro e a admin mudam isso.
 */
export default function ShareModal({ board, user, onClose, onChangeRestricted }) {
  const [convites, setConvites] = useState([])
  const [email, setEmail] = useState('')
  const [msg, setMsg] = useState('')
  const [erro, setErro] = useState('')
  const [busy, setBusy] = useState(false)
  const [restrito, setRestrito] = useState(!!board.restricted)
  const podeTrancar = user.is_admin || board.created_by === user.id

  const load = useCallback(async () => {
    const { data } = await supabase.from('board_invites').select('email, created_at').eq('board_id', board.id).order('created_at')
    setConvites(data || [])
  }, [board.id])
  useEffect(() => { load() }, [load])

  const convidar = async () => {
    const em = email.trim().toLowerCase()
    if (!EMAIL.test(em)) { setErro('Esse e-mail não parece certo'); return }
    setBusy(true); setErro(''); setMsg('')
    try {
      const { data, error } = await supabase.functions.invoke('board-access', {
        body: { acao: 'convidar', email: em, board: board.id, redirectTo: window.location.origin },
      })
      const motivo = error ? await lerErro(error) : data?.error
      if (motivo) throw new Error(motivo)
      setEmail('')
      setMsg('Convite enviado para ' + em + (em.endsWith(DOMINIO) ? '.' : '. Essa pessoa vai ver só este quadro.'))
      load()
    } catch (e) {
      setErro(e?.message || 'Não deu pra convidar agora')
    } finally {
      setBusy(false)
    }
  }

  const remover = async (em) => {
    if (!confirm('Tirar o acesso de ' + em + ' a este quadro?')) return
    const { error } = await supabase.from('board_invites').delete().eq('board_id', board.id).eq('email', em)
    if (error) { setErro('Não deu pra remover: ' + error.message); return }
    load()
  }

  const trocarModo = async (nv) => {
    if (nv === restrito) return
    setRestrito(nv)
    const { error } = await supabase.from('boards').update({ restricted: nv }).eq('id', board.id)
    if (error) { setRestrito(!nv); setErro('Não deu pra alterar: ' + error.message); return }
    onChangeRestricted?.(nv)
  }

  return (
    <div className="modal-bg" onClick={onClose} onPointerDown={(e) => e.stopPropagation()}>
      <div className="modal share" onClick={(e) => e.stopPropagation()}>
        <h1>Compartilhar “{board.name}”</h1>
        <p>Convide por e-mail, da Omnia ou de fora. Quem é de fora vê só os quadros para os quais foi convidado.</p>

        <div className="share-modo">
          <label className={!restrito ? 'on' : ''}>
            <input type="radio" checked={!restrito} disabled={!podeTrancar} onChange={() => trocarModo(false)} />
            <span><b>Equipe Omnia + convidados</b><small>todo mundo da Omnia vê este quadro</small></span>
          </label>
          <label className={restrito ? 'on' : ''}>
            <input type="radio" checked={restrito} disabled={!podeTrancar} onChange={() => trocarModo(true)} />
            <span><b>Só os convidados</b><small>além de quem criou e da admin</small></span>
          </label>
          {!podeTrancar && <div className="share-nota">Só quem criou o quadro muda essa opção.</div>}
        </div>

        <div className="share-add">
          <input type="email" placeholder="email@empresa.com.br" value={email}
            onChange={(e) => { setEmail(e.target.value); setErro('') }}
            onKeyDown={(e) => e.key === 'Enter' && !busy && convidar()} />
          <button className="btn primary" onClick={convidar} disabled={busy}>{busy ? 'Enviando…' : 'Convidar'}</button>
        </div>
        {erro && <div className="share-msg erro">{erro}</div>}
        {msg && <div className="share-msg">{msg}</div>}

        <div className="member-list">
          {convites.map((c) => (
            <div key={c.email} className="member">
              <span>{c.email}{!c.email.endsWith(DOMINIO) && <em className="tag-fora">de fora</em>}</span>
              <button onClick={() => remover(c.email)}>remover</button>
            </div>
          ))}
          {!convites.length && <div className="muted" style={{ padding: '8px 0' }}>Ninguém convidado ainda.</div>}
        </div>
        <button className="btn" style={{ width: '100%', marginTop: 14 }} onClick={onClose}>Fechar</button>
      </div>
    </div>
  )
}
