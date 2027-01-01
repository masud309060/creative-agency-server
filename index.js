const express = require('express');
const { MongoClient, ObjectId } = require('mongodb');
const path = require('path');
const fs = require('fs-extra');
const cors = require('cors');
const fileUpload = require('express-fileupload');
require('dotenv').config();

const app = express();

app.use(express.json());
app.use(cors());
app.use(express.static('services'));
app.use(fileUpload());

const cleanEnv = (val) =>
  typeof val === 'string' ? val.trim().replace(/^['"]|['"]$/g, '') : '';

const dbName = cleanEnv(process.env.DB_NAME) || 'CreativeAgency';
const dbCluster = cleanEnv(process.env.DB_CLUSTER) || 'cluster0.rrq7z.mongodb.net';
const dbUser = cleanEnv(process.env.DB_USER);
const dbPassword = cleanEnv(process.env.DB_PASSWORD);
const rawMongoUri = cleanEnv(process.env.MONGODB_URI);

const uri =
  rawMongoUri ||
  (dbUser && dbPassword
    ? `mongodb+srv://${encodeURIComponent(dbUser)}:${encodeURIComponent(dbPassword)}@${dbCluster}/${dbName}?retryWrites=true&w=majority`
    : null);

const servicesDir = path.join(__dirname, 'services');
fs.ensureDirSync(servicesDir);

let servicesCollection;
let ordersCollection;
let reviewsCollection;
let adminsCollection;

async function connectDB() {
  if (!uri) {
    console.warn(
      'Warning: MongoDB credentials are not configured in .env (set MONGODB_URI or DB_USER and DB_PASSWORD).'
    );
    return;
  }

  try {
    const client = new MongoClient(uri);
    await client.connect();
    const db = client.db(dbName);
    servicesCollection = db.collection('services');
    ordersCollection = db.collection('orders');
    reviewsCollection = db.collection('reviews');
    adminsCollection = db.collection('admin');
    console.log('Connected to MongoDB');
  } catch (err) {
    console.error('MongoDB connection error:', err.message);
  }
}

connectDB();

const requireDb = (req, res, next) => {
  if (!servicesCollection || !ordersCollection || !reviewsCollection || !adminsCollection) {
    return res.status(503).send({ msg: 'Database connection is not ready yet' });
  }
  return next();
};

app.get('/', (req, res) => {
  res.send('Creative Agency Server is running');
});

app.post('/addService', requireDb, (req, res) => {
  const file = req.files && req.files.file;
  const { name, description } = req.body;

  if (!file) {
    return res.status(400).send({ msg: 'Service icon file is required' });
  }

  const filePath = path.join(servicesDir, path.basename(file.name));
  file.mv(filePath, async (mvErr) => {
    if (mvErr) {
      return res.status(500).send({ msg: 'Failed to upload image' });
    }

    try {
      const newImg = fs.readFileSync(filePath);
      const encImg = newImg.toString('base64');
      const image = {
        contentType: file.mimetype,
        size: file.size,
        img: Buffer.from(encImg, 'base64'),
      };

      const result = await servicesCollection.insertOne({ name, description, image });
      await fs.remove(filePath).catch((rmErr) => {
        console.error('Failed to clean up temp file:', rmErr);
      });
      return res.send(Boolean(result.insertedId));
    } catch {
      return res.status(500).send({ msg: 'Failed to save service' });
    }
  });
});

app.get('/services', requireDb, async (req, res) => {
  try {
    const documents = await servicesCollection.find({}).limit(6).toArray();
    return res.send(documents);
  } catch {
    return res.status(500).send({ msg: 'Failed to fetch services' });
  }
});

app.get('/getService/:id', requireDb, async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) {
    return res.status(400).send({ msg: 'Invalid service ID' });
  }
  try {
    const service = await servicesCollection.findOne({ _id: new ObjectId(req.params.id) });
    if (!service) {
      return res.status(404).send({ msg: 'Service not found' });
    }
    return res.send(service);
  } catch {
    return res.status(500).send({ msg: 'Failed to fetch service' });
  }
});

app.post('/addOrder', requireDb, async (req, res) => {
  const file = req.files && req.files.file;
  const {
    name,
    email,
    message,
    serviceName,
    serviceDescription,
    serviceImg,
    serviceId,
    price,
  } = req.body;

  const saveOrder = async (image = null) => {
    try {
      const result = await ordersCollection.insertOne({
        name,
        email,
        message,
        serviceName,
        serviceDescription,
        serviceImg,
        serviceId,
        price,
        status: 'pending',
        image,
      });
      return res.send(Boolean(result.insertedId));
    } catch {
      return res.status(500).send({ msg: 'Failed to place order' });
    }
  };

  if (!file) {
    return saveOrder(null);
  }

  const filePath = path.join(servicesDir, path.basename(file.name));
  file.mv(filePath, async (mvErr) => {
    if (mvErr) {
      console.error(mvErr);
      return res.status(500).send({ msg: 'Failed to upload image' });
    }
    try {
      const newImg = fs.readFileSync(filePath);
      const encImg = newImg.toString('base64');
      const image = {
        contentType: file.mimetype,
        size: file.size,
        img: Buffer.from(encImg, 'base64'),
      };
      await fs.remove(filePath).catch((rmErr) => {
        console.error(rmErr);
      });
      return saveOrder(image);
    } catch {
      return res.status(500).send({ msg: 'Failed to process image' });
    }
  });
});

app.get('/serviceList/:email', requireDb, async (req, res) => {
  const email = req.params.email;
  try {
    const admins = await adminsCollection.find({ email }).toArray();
    const query = admins.length > 0 ? {} : { email };
    const documents = await ordersCollection.find(query).toArray();
    return res.send(documents);
  } catch {
    return res.status(500).send({ msg: 'Failed to fetch orders' });
  }
});

app.patch('/updateOrderStatus/:id', requireDb, async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) {
    return res.status(400).send({ msg: 'Invalid order ID' });
  }
  const { status } = req.body;
  try {
    const result = await ordersCollection.updateOne(
      { _id: new ObjectId(req.params.id) },
      { $set: { status } }
    );
    return res.send(result.modifiedCount > 0);
  } catch {
    return res.status(500).send({ msg: 'Failed to update status' });
  }
});

app.post('/addReview', requireDb, async (req, res) => {
  try {
    const result = await reviewsCollection.insertOne(req.body);
    return res.send(Boolean(result.insertedId));
  } catch {
    return res.status(500).send({ msg: 'Failed to add review' });
  }
});

app.get('/reviews', requireDb, async (req, res) => {
  try {
    const documents = await reviewsCollection.find({}).limit(6).toArray();
    return res.send(documents);
  } catch {
    return res.status(500).send({ msg: 'Failed to fetch reviews' });
  }
});

app.post('/addAdmin', requireDb, async (req, res) => {
  try {
    const result = await adminsCollection.insertOne(req.body);
    return res.send(Boolean(result.insertedId));
  } catch {
    return res.status(500).send({ msg: 'Failed to add admin' });
  }
});

app.post('/isAdmin', requireDb, async (req, res) => {
  const email = req.body.email;
  try {
    const admins = await adminsCollection.find({ email }).toArray();
    return res.send(admins.length > 0);
  } catch {
    return res.status(500).send(false);
  }
});

const port = process.env.PORT || 5000;
app.listen(port, () => {
  console.log(`Server listening on port ${port}`);
});
