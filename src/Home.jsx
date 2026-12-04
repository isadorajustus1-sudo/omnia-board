import React, { useEffect, useState, useCallback } from 'react'
import { supabase } from './supabase'
import ShareModal from './Share'

export default function Home({ user, onOpenBoard }) {
  const [folders, setFolders] = useState([])
  const [boards, setBoards] = useState([])
  const [sel, setSel] = useState('all')
  const [loading, setLoading] = useState(true)
  const [shareBoard, setShareBoard] = useState(null)
  const [moveBoard, setMoveBoard] = useState(null)
  const [dragOver, setDragOver] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    const [f, b] = await Promise.all([
      user.equipe ? supabase.from('folders').select('*').order('name') : Promise.resolve({ data: [] }),
      supabase.from('boards').select('id,name,folder_id,updated_at,created_by,restricted').order('updated_at', { ascending: false }),
    ])
    setFolders(f.data || []); setBoards(b.data || []); setLoading(false)
  }, [user.equipe])
  useEffect(() => { load() }, [load])

  const newFolder = async () => {
    const name = prompt('Nome do cliente / pasta:'); if (!name) return
    const { data, error } = await supabase.from('folders').insert({ name, created_by: user.id }).select().single()
    if (data) { setFolders(f => [...f, data].sort((a, b) => a.name.localeCompare(b.name))); setSel(data.id) }
    else alert('Não deu pra criar a pasta: ' + (error?.message || ''))
  }
  const newBoard = async () => {
    const name = prompt('Nome do quadro:', 'Novo quadro') || 'Novo quadro'
    const folder_id = sel === 'all' ? null : sel
    const id = (crypto?.randomUUID?.() || (Date.now() + '-' + Math.random().toString(16).slice(2)))
    const { error } = await supabase.from('boards').insert({ id, name, folder_id, created_by: user.id })
    if (error) { alert('Não deu pra criar o quadro: ' + error.message); return }
    onOpenBoard(id)
  }
  const renameBoard = async (bd) => { const name = prompt('Renomear quadro:', bd.name); if (!name) return; await supabase.from('boards').update({ name }).eq('id', bd.id); setBoards(bs => bs.map(x => x.id === bd.id ? { ...x, name } : x)) }
  const toggleRestrict = async (bd) => {
    const nv = !bd.restricted
    setBoards(bs => bs.map(x => x.id === bd.id ? { ...x, restricted: nv } : x)) // otimista
    const { error } = await supabase.from('boards').update({ restricted: nv }).eq('id', bd.id)
    if (error) { alert('Não deu pra alterar: ' + error.message); setBoards(bs => bs.map(x => x.id === bd.id ? { ...x, restricted: !nv } : x)) }
  }
  const delBoard = async (bd) => { if (!confirm('Apagar o quadro "' + bd.name + '"? Isso não tem volta.')) return; await supabase.from('boards').delete().eq('id', bd.id); setBoards(bs => bs.filter(x => x.id !== bd.id)) }
  const renameFolder = async (f) => { const name = prompt('Renomear pasta:', f.name); if (!name || name === f.name) return; await supabase.from('folders').update({ name }).eq('id', f.id); setFolders(fs => fs.map(x => x.id === f.id ? { ...x, name } : x)) }
  const delFolder = async (f) => { if (!confirm('Apagar a pasta "' + f.name + '"? Os quadros dela ficam sem pasta (não são apagados).')) return; await supabase.from('folders').delete().eq('id', f.id); setFolders(fs => fs.filter(x => x.id !== f.id)); setBoards(bs => bs.map(x => x.folder_id === f.id ? { ...x, folder_id: null } : x)); if (sel === f.id) setSel('all') }
  const moveTo = async (bd, folder_id) => {
    setMoveBoard(null); setDragOver(null)
    setBoards(bs => bs.map(x => x.id === bd.id ? { ...x, folder_id } : x)) // otimista
    const { error } = await supabase.from('boards').update({ folder_id }).eq('id', bd.id)
    if (error) { alert('Não deu pra mover: ' + error.message); load() }
  }
  const onDropFolder = (folderId) => (e) => {
    e.preventDefault(); setDragOver(null)
    const id = e.dataTransfer.getData('board')
    const bd = boards.find(b => b.id === id)
    if (bd && bd.folder_id !== folderId) moveTo(bd, folderId)
  }

  const visible = boards.filter(b => sel === 'all' || b.folder_id === sel)
  const canManage = (bd) => user.is_admin || bd.created_by === user.id

  return (
    <div className="home">
      <aside className="side">
        <div className="side-brand"><img className="brand-img" src="/logo.png" alt="omnia.board" /></div>
        <button
          className={'side-item' + (sel === 'all' ? ' on' : '') + (dragOver === 'root' ? ' drop' : '')}
          onClick={() => setSel('all')}
          onDragOver={(e) => { e.preventDefault(); setDragOver('root') }}
          onDragLeave={() => setDragOver(d => d === 'root' ? null : d)}
          onDrop={onDropFolder(null)}
        >🗂️ Todos os quadros</button>
        {user.equipe && <div className="side-label"><span>Clientes</span><button className="mini" onClick={newFolder}>+ pasta</button></div>}
        {user.equipe && <div className="side-folders">
          {folders.map(f => (
            <div key={f.id}
              className={'side-folder-row' + (sel === f.id ? ' on' : '') + (dragOver === f.id ? ' drop' : '')}
              onDragOver={(e) => { e.preventDefault(); setDragOver(f.id) }}
              onDragLeave={() => setDragOver(d => d === f.id ? null : d)}
              onDrop={onDropFolder(f.id)}>
              <button className="side-item folder-btn" onClick={() => setSel(f.id)} onDoubleClick={() => (user.is_admin || f.created_by === user.id) && renameFolder(f)} title={f.name}>📁 {f.name}</button>
              {(user.is_admin || f.created_by === user.id) && (
                <span className="folder-actions">
                  <button title="Renomear pasta" onClick={(e) => { e.stopPropagation(); renameFolder(f) }}>✏️</button>
                  <button title="Apagar pasta" onClick={(e) => { e.stopPropagation(); delFolder(f) }}>🗑️</button>
                </span>
              )}
            </div>
          ))}
          {!folders.length && <div className="side-empty">nenhuma pasta ainda</div>}
        </div>}
        <div className="side-user">
          <div className="ava-sm">{(user.name || '?').slice(0, 1).toUpperCase()}</div>
          <div className="side-user-info"><b>{user.name} {user.is_admin && <span className="badge">admin</span>}</b><div className="side-email">{user.email}</div></div>
          <button className="mini" onClick={() => supabase.auth.signOut()}>sair</button>
        </div>
      </aside>

      <main className="main">
        <div className="main-head">
          <h1>{!user.equipe ? 'Quadros compartilhados com você' : sel === 'all' ? 'Todos os quadros' : (folders.find(f => f.id === sel)?.name || 'Pasta')}</h1>
          {user.equipe && <button className="btn primary" onClick={newBoard}>+ Novo quadro</button>}
        </div>
        {loading ? <div className="muted">Carregando…</div> : (
          <div className="board-grid">
            {visible.map(bd => (
              <div key={bd.id} className="board-card"
                draggable={canManage(bd)}
                onDragStart={(e) => { e.dataTransfer.setData('board', bd.id); e.dataTransfer.effectAllowed = 'move' }}
                onClick={() => onOpenBoard(bd.id)}>
                <div className="board-thumb">▦</div>
                <div className="board-meta">
                  <div className="board-title">{bd.restricted && <span className="lock" title="Só os convidados (e quem criou) veem">🔒 </span>}{bd.name}</div>
                  <div className="board-sub">{!user.equipe ? 'compartilhado com você' : bd.restricted ? 'só convidados' : (bd.folder_id ? (folders.find(f => f.id === bd.folder_id)?.name || '—') : 'aberto pra equipe')}</div>
                </div>
                {user.equipe && (
                  <div className="board-actions" onClick={(e) => e.stopPropagation()}>
                    <button title="Compartilhar por e-mail" onClick={() => setShareBoard(bd)}>👥</button>
                  {canManage(bd) && <>
                    <button title={bd.restricted ? 'Abrir pra equipe toda' : 'Deixar só pros convidados'} onClick={() => toggleRestrict(bd)}>{bd.restricted ? '🔒' : '🔓'}</button>
                    <button title="Mover para pasta" onClick={() => setMoveBoard(bd)}>📁</button>
                    <button title="Renomear" onClick={() => renameBoard(bd)}>✏️</button>
                    <button title="Apagar" onClick={() => delBoard(bd)}>🗑️</button>
                  </>}
                  </div>
                )}
              </div>
            ))}
            {!visible.length && <div className="muted">{user.equipe ? 'Nenhum quadro aqui ainda. Crie o primeiro 👆' : 'Nenhum quadro compartilhado com você ainda.'}</div>}
          </div>
        )}
      </main>

      {shareBoard && <ShareModal board={shareBoard} user={user} onClose={() => setShareBoard(null)}
        onChangeRestricted={(nv) => setBoards(bs => bs.map(x => x.id === shareBoard.id ? { ...x, restricted: nv } : x))} />}

      {moveBoard && (
        <div className="modal-bg" onClick={() => setMoveBoard(null)}>
          <div className="modal share" onClick={(e) => e.stopPropagation()}>
            <h1>Mover “{moveBoard.name}”</h1>
            <p>Escolha a pasta (cliente). Dica: também dá pra arrastar o card direto pra pasta na lateral.</p>
            <div className="member-list">
              <button className={'move-opt' + (!moveBoard.folder_id ? ' on' : '')} onClick={() => moveTo(moveBoard, null)}>🗂️ Sem pasta</button>
              {folders.map(f => (
                <button key={f.id} className={'move-opt' + (moveBoard.folder_id === f.id ? ' on' : '')} onClick={() => moveTo(moveBoard, f.id)}>📁 {f.name}</button>
              ))}
              {!folders.length && <div className="muted" style={{ padding: '8px 0' }}>Você ainda não criou nenhuma pasta.</div>}
            </div>
            <button className="btn" style={{ width: '100%', marginTop: 14 }} onClick={() => setMoveBoard(null)}>Fechar</button>
          </div>
        </div>
      )}
    </div>
  )
}
