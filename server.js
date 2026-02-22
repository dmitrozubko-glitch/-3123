const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Database initialization
const db = new sqlite3.Database('./database.db', (err) => {
  if (err) console.error(err);
  else console.log('Connected to SQLite database');
});

// Create tables
db.serialize(() => {
  // Users table
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    role TEXT DEFAULT 'user',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);

  // Forum categories
  db.run(`CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    order_num INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);

  // Forum topics
  db.run(`CREATE TABLE IF NOT EXISTS topics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    views INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(category_id) REFERENCES categories(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
  )`);

  // Forum posts
  db.run(`CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(topic_id) REFERENCES topics(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
  )`);

  // Create default admin user if not exists
  bcrypt.hash('09102014', 10, (err, hash) => {
    if (err) return console.error(err);
    db.get("SELECT id FROM users WHERE username = 'Dmitro'", (err, row) => {
      if (!row) {
        db.run(
          "INSERT INTO users (username, password, email, role) VALUES (?, ?, ?, ?)",
          ['Dmitro', hash, 'dmitro@blackzone.com', 'admin'],
          (err) => {
            if (err) console.error('Error creating admin:', err);
            else console.log('Admin user created: Dmitro / 09102014');
          }
        );
      }
    });
  });

  // Create default categories
  const categories = [
    { name: 'Новини', description: 'Новини та оновлення гри' },
    { name: 'Загальна курилка', description: 'Вільне спілкування' },
    { name: 'Технічна підтримка', description: 'Допомога та підтримка' },
    { name: 'Правила', description: 'Правила сервера' }
  ];

  categories.forEach((cat, idx) => {
    db.get("SELECT id FROM categories WHERE name = ?", [cat.name], (err, row) => {
      if (!row) {
        db.run(
          "INSERT INTO categories (name, description, order_num) VALUES (?, ?, ?)",
          [cat.name, cat.description, idx]
        );
      }
    });
  });
});

// Helper function to verify token
function getSessionUser(req) {
  const token = req.headers['authorization'];
  if (!token) return null;
  
  try {
    const userId = parseInt(token.replace('Bearer ', ''));
    return userId;
  } catch {
    return null;
  }
}

// ==================== AUTH ROUTES ====================

// Register
app.post('/api/auth/register', (req, res) => {
  const { username, email, password } = req.body;

  if (!username || !email || !password) {
    return res.status(400).json({ error: 'All fields required' });
  }

  bcrypt.hash(password, 10, (err, hash) => {
    if (err) return res.status(500).json({ error: 'Hash error' });

    db.run(
      'INSERT INTO users (username, email, password, role) VALUES (?, ?, ?, ?)',
      [username, email, hash, 'user'],
      function(err) {
        if (err) {
          return res.status(400).json({ error: 'Username or email already exists' });
        }
        res.json({ id: this.lastID, username, email });
      }
    );
  });
});

// Login
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  db.get('SELECT * FROM users WHERE username = ?', [username], (err, user) => {
    if (err || !user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    bcrypt.compare(password, user.password, (err, isValid) => {
      if (err || !isValid) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      res.json({
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        token: `Bearer ${user.id}`
      });
    });
  });
});

// Get current user
app.get('/api/auth/me', (req, res) => {
  const userId = getSessionUser(req);
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });

  db.get('SELECT id, username, email, role FROM users WHERE id = ?', [userId], (err, user) => {
    if (err || !user) return res.status(401).json({ error: 'User not found' });
    res.json(user);
  });
});

// ==================== FORUM ROUTES ====================

// Get all categories
app.get('/api/forum/categories', (req, res) => {
  db.all('SELECT * FROM categories ORDER BY order_num ASC', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// Get category with topics
app.get('/api/forum/categories/:id', (req, res) => {
  const categoryId = req.params.id;

  db.get('SELECT * FROM categories WHERE id = ?', [categoryId], (err, category) => {
    if (err || !category) return res.status(404).json({ error: 'Category not found' });

    db.all(
      'SELECT t.*, u.username FROM topics t JOIN users u ON t.user_id = u.id WHERE t.category_id = ? ORDER BY t.created_at DESC',
      [categoryId],
      (err, topics) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ category, topics });
      }
    );
  });
});

// Create topic
app.post('/api/forum/topics', (req, res) => {
  const userId = getSessionUser(req);
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });

  const { categoryId, title, content } = req.body;

  if (!categoryId || !title || !content) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  db.run(
    'INSERT INTO topics (category_id, title, content, user_id) VALUES (?, ?, ?, ?)',
    [categoryId, title, content, userId],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ id: this.lastID, categoryId, title, content, user_id: userId });
    }
  );
});

// Get topic with posts
app.get('/api/forum/topics/:id', (req, res) => {
  const topicId = req.params.id;

  db.get(
    'SELECT t.*, u.username FROM topics t JOIN users u ON t.user_id = u.id WHERE t.id = ?',
    [topicId],
    (err, topic) => {
      if (err || !topic) return res.status(404).json({ error: 'Topic not found' });

      // Increment views
      db.run('UPDATE topics SET views = views + 1 WHERE id = ?', [topicId]);

      db.all(
        'SELECT p.*, u.username FROM posts p JOIN users u ON p.user_id = u.id WHERE p.topic_id = ? ORDER BY p.created_at ASC',
        [topicId],
        (err, posts) => {
          if (err) return res.status(500).json({ error: err.message });
          res.json({ topic, posts });
        }
      );
    }
  );
});

// Create post
app.post('/api/forum/posts', (req, res) => {
  const userId = getSessionUser(req);
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });

  const { topicId, content } = req.body;

  if (!topicId || !content) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  db.run(
    'INSERT INTO posts (topic_id, user_id, content) VALUES (?, ?, ?)',
    [topicId, userId, content],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });

      // Update topic timestamp
      db.run('UPDATE topics SET updated_at = CURRENT_TIMESTAMP WHERE id = ?', [topicId]);

      res.json({ id: this.lastID, topicId, user_id: userId, content });
    }
  );
});

// ==================== ADMIN ROUTES ====================

// Check if admin
function isAdmin(req) {
  const userId = getSessionUser(req);
  if (!userId) return false;
  
  let isAdminUser = false;
  db.get('SELECT role FROM users WHERE id = ?', [userId], (err, user) => {
    if (user && user.role === 'admin') {
      isAdminUser = true;
    }
  });
  
  return isAdminUser;
}

// Get all users (admin only)
app.get('/api/admin/users', (req, res) => {
  const userId = getSessionUser(req);
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });

  db.get('SELECT role FROM users WHERE id = ?', [userId], (err, user) => {
    if (err || !user || user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied' });
    }

    db.all(
      'SELECT id, username, email, role, created_at FROM users ORDER BY created_at DESC',
      (err, users) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(users);
      }
    );
  });
});

// Update user role (admin only)
app.put('/api/admin/users/:id/role', (req, res) => {
  const userId = getSessionUser(req);
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });

  db.get('SELECT role FROM users WHERE id = ?', [userId], (err, user) => {
    if (err || !user || user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied' });
    }

    const { role } = req.body;
    const targetUserId = req.params.id;

    if (!['user', 'moderator', 'admin'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }

    db.run('UPDATE users SET role = ? WHERE id = ?', [role, targetUserId], (err) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'User role updated' });
    });
  });
});

// Delete user (admin only)
app.delete('/api/admin/users/:id', (req, res) => {
  const userId = getSessionUser(req);
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });

  db.get('SELECT role FROM users WHERE id = ?', [userId], (err, user) => {
    if (err || !user || user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied' });
    }

    const targetUserId = req.params.id;
    if (targetUserId == userId) {
      return res.status(400).json({ error: 'Cannot delete yourself' });
    }

    db.run('DELETE FROM users WHERE id = ?', [targetUserId], (err) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'User deleted' });
    });
  });
});

// Get all topics (admin only)
app.get('/api/admin/topics', (req, res) => {
  const userId = getSessionUser(req);
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });

  db.get('SELECT role FROM users WHERE id = ?', [userId], (err, user) => {
    if (err || !user || user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied' });
    }

    db.all(
      'SELECT t.*, u.username, c.name as category_name FROM topics t JOIN users u ON t.user_id = u.id JOIN categories c ON t.category_id = c.id ORDER BY t.created_at DESC',
      (err, topics) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(topics);
      }
    );
  });
});

// Delete topic (admin only)
app.delete('/api/admin/topics/:id', (req, res) => {
  const userId = getSessionUser(req);
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });

  db.get('SELECT role FROM users WHERE id = ?', [userId], (err, user) => {
    if (err || !user || user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied' });
    }

    db.run('DELETE FROM posts WHERE topic_id = ?', [req.params.id]);
    db.run('DELETE FROM topics WHERE id = ?', [req.params.id], (err) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'Topic deleted' });
    });
  });
});

// Get forum statistics (admin only)
app.get('/api/admin/statistics', (req, res) => {
  const userId = getSessionUser(req);
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });

  db.get('SELECT role FROM users WHERE id = ?', [userId], (err, user) => {
    if (err || !user || user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied' });
    }

    const stats = {};

    db.get('SELECT COUNT(*) as count FROM users', (err, result) => {
      stats.totalUsers = result.count;

      db.get('SELECT COUNT(*) as count FROM topics', (err, result) => {
        stats.totalTopics = result.count;

        db.get('SELECT COUNT(*) as count FROM posts', (err, result) => {
          stats.totalPosts = result.count;

          db.get('SELECT COUNT(*) as count FROM categories', (err, result) => {
            stats.totalCategories = result.count;
            res.json(stats);
          });
        });
      });
    });
  });
});

// Serve main page
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Serve forum page
app.get('/forum', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'forum.html'));
});

// Serve admin page
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Start server
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
