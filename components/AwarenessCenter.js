
'use client';

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

export default function AwarenessCenter({ profile }) {
  const [modules, setModules] = useState([]);
  const [progress, setProgress] = useState([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState(null);

  async function loadTraining() {
    if (!profile?.business_id) {
      setLoading(false);
      return;
    }

    const [moduleResult, progressResult] = await Promise.all([
      supabase
        .from('training_modules')
        .select('*')
        .or(`business_id.is.null,business_id.eq.${profile.business_id}`)
        .order('created_at', { ascending: false }),

      supabase
        .from('training_progress')
        .select('*')
        .eq('business_id', profile.business_id)
        .eq('user_id', profile.id)
    ]);

    if (moduleResult.error) {
      setMessage(moduleResult.error.message);
    } else if (progressResult.error) {
      setMessage(progressResult.error.message);
    } else {
      setModules(moduleResult.data || []);
      setProgress(progressResult.data || []);
    }

    setLoading(false);
  }

  useEffect(() => {
    loadTraining();
  }, [profile?.business_id, profile?.id]);

  function isCompleted(moduleId) {
    return progress.some(
      item => item.module_id === moduleId && item.completed
    );
  }

  async function markCompleted(moduleId, quiz = []) {
    const answers = quiz.map((_, i) => document.querySelector(`input[name="q${moduleId}-${i}"]:checked`)?.value);
    if (quiz.some((q, i) => Number(answers[i] ?? -1) !== q.answer)) { setMessage('Some answers are missing or wrong. Please try again.'); return; }
    setMessage('');

    const { error } = await supabase
      .from('training_progress')
      .upsert({
        business_id: profile.business_id,
        user_id: profile.id,
        module_id: moduleId,
        completed: true,
        quiz_score: quiz.length,
        completed_at: new Date().toISOString()
      }, {
        onConflict: 'user_id,module_id'
      });

    if (error) {
      setMessage(error.message);
      return;
    }

    setMessage('Training marked as completed.');
    setSelected(null);
    await loadTraining();
  }

  const completedCount = modules.filter(
    module => isCompleted(module.id)
  ).length;

  return (
    <>
      <div className="card">
        <h2>Cybersecurity Awareness Center</h2>
        <p>
          Learn cybersecurity practices and complete your assigned
          awareness training.
        </p>

        <div className="grid">
          <div className="stat">
            <b>{modules.length}</b>
            Available Modules
          </div>

          <div className="stat">
            <b>{completedCount}</b>
            Completed
          </div>

          <div className="stat">
            <b>{modules.length - completedCount}</b>
            Remaining
          </div>
        </div>
      </div>

      {message && <p>{message}</p>}

      {loading && <p>Loading training modules...</p>}

      {!loading && modules.length === 0 && (
        <div className="card">
          No training modules available yet.
        </div>
      )}

      {modules.map(module => (
        <div className="card" key={module.id}>
          <h3>{module.title}</h3>
          <p><b>Topic:</b> {module.topic}</p>

          <p>
            <span className={`tag ${
              isCompleted(module.id) ? 'low' : 'moderate'
            }`}>
              {isCompleted(module.id) ? 'Completed' : 'Not completed'}
            </span>
          </p>

          <button
            className="btn"
            onClick={() => setSelected(
              selected?.id === module.id ? null : module
            )}
          >
            {selected?.id === module.id ? 'Close Lesson' : 'View Lesson'}
          </button>

          {selected?.id === module.id && (
            <div style={{ marginTop: 16 }}>
              <div style={{ whiteSpace: 'pre-wrap' }}>
                {module.content}
              </div>

              {!isCompleted(module.id) && (module.quiz || []).map((q, i) => (
                <fieldset key={i}><legend>{q.q}</legend>
                  {q.options.map((o, j) => <label key={j}><input type="radio" name={`q${module.id}-${i}`} value={j} /> {o} </label>)}
                </fieldset>
              ))}

              {!isCompleted(module.id) && (
                <button
                  className="btn green"
                  style={{ marginTop: 16 }}
                  onClick={() => markCompleted(module.id, module.quiz || [])}
                >
                  Mark as Completed
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </>
  );
}
