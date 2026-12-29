// Слой данных. Реальная реализация поверх Supabase; в тестах подменяется через window.__API__
const T = { objects: 'cl_objects', accounts: 'cl_accounts', articles: 'cl_articles', ops: 'cl_operations', planned: 'cl_planned', members: 'cl_members', branches: 'cl_branches', owners: 'cl_branch_owners' };

export function createApi() {
  const cfg = window.CL_CONFIG || {};
  const sb = window.supabase.createClient(cfg.url, cfg.key);
  const fail = e => { if (e) throw new Error(e.message || String(e)); };

  async function loadAll(table, order) {
    const out = []; const size = 1000;
    for (let from = 0; ; from += size) {
      const { data, error } = await sb.from(table).select('*').order(order, { ascending: true }).range(from, from + size - 1);
      fail(error); out.push(...data); if (data.length < size) break;
    }
    return out;
  }
  return {
    async ownerReady() {
      const { error } = await sb.rpc('cl_owner_reports');
      return error?.code === '42501' && error.message === 'Требуется роль собственника';
    },
    async ownerReports() {
      const { data, error } = await sb.rpc('cl_owner_reports');
      fail(error);
      return data;
    },
    async ownerTaxReserves() {
      const { data, error } = await sb.rpc('cl_owner_usn_reserves');
      fail(error);
      return data || [];
    },
    async statementBindings(bank) {
      const results=await Promise.all(['cl_statement_account_links','cl_statements'].map(table=>sb.from(table).select('account_id').eq('bank_account',bank)));
      for(const result of results) fail(result.error);
      return results.flatMap(result=>result.data || []);
    },
    async crmExports() {
      const [b,i]=await Promise.all([sb.from('cl_crm_export_batches').select('*').is('completed_at',null),loadAll('cl_crm_export_items','operation_id')]);
      fail(b.error); return {pending:b.data[0]||null,items:i};
    },
    async prepareCrmExport(args) {const {data,error}=await sb.rpc('cl_prepare_crm_export',args);fail(error);return data;},
    async completeCrmExport(batch) {const {data,error}=await sb.rpc('cl_complete_crm_export',{batch});fail(error);return data;},
    async importChatRows(args) {
      const { data,error }=await sb.rpc('cl_import_chat_rows',args);
      fail(error); return data;
    },
    async importStatement(args) {
      const { data, error } = await sb.rpc('cl_import_statement', args);
      fail(error); return data;
    },
    async session() { const { data } = await sb.auth.getSession(); return data.session ? { email: data.session.user.email, id: data.session.user.id } : null; },
    async signIn(email, password) { const { error } = await sb.auth.signInWithPassword({ email, password }); fail(error); },
    async resetPassword(email) {
      const redirectTo = new URL(window.location.pathname, window.location.origin);
      redirectTo.searchParams.set('recovery', '1');
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectTo.toString() });
      fail(error);
    },
    async changePassword(password) { const { error } = await sb.auth.updateUser({ password }); fail(error); },
    async signUp(email, password) { const { data, error } = await sb.auth.signUp({ email, password }); fail(error); return { needsConfirm: !data.session }; },
    async signOut() { await sb.auth.signOut(); },
    async register() { const { data, error } = await sb.rpc('cl_register'); fail(error); return data; },
    load: table => loadAll(T[table], 'id'),
    async insert(table, row) { const { data, error } = await sb.from(T[table]).insert(row).select().single(); fail(error); return data; },
    async update(table, id, patch) { const { data, error } = await sb.from(T[table]).update(patch).eq('id', id).select().single(); fail(error); return data; },
    async remove(table, id) { const { error } = await sb.from(T[table]).delete().eq('id', id); fail(error); },
    async updateMember(userId, patch) { const { error } = await sb.from(T.members).update(patch).eq('user_id', userId); fail(error); },
    async removeMember(userId) { const { error } = await sb.from(T.members).delete().eq('user_id', userId); fail(error); },
    async loadMembers() { const { data, error } = await sb.from(T.members).select('*').order('created_at'); fail(error); return data; },
  };
}
