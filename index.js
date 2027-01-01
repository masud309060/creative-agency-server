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

if (!uri) {
  console.warn(
    'Warning: MongoDB credentials are not configured in .env (set MONGODB_URI or DB_USER and DB_PASSWORD).'
  );
} else {
  const client = new MongoClient(uri, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
  });

  client.connect((err) => {
    if (err) {
      console.error('MongoDB connection error:', err.message);
      return;
    }

    const db = client.db(dbName);
    const servicesCollection = db.collection('services');
    const ordersCollection = db.collection('orders');
    const reviewsCollection = db.collection('reviews');
    const adminsCollection = db.collection('admin');

    app.post('/addService', (req, res) => {
      const file = req.files && req.files.file;
      const { name, description } = req.body;

      if (!file) {
        return res.status(400).send({ msg: 'Service icon file is required' });
      }

      const filePath = path.join(servicesDir, path.basename(file.name));
      file.mv(filePath, (mvErr) => {
        if (mvErr) {
          return res.status(500).send({ msg: 'Failed to upload image' });
        }

        const newImg = fs.readFileSync(filePath);
        const encImg = newImg.toString('base64');
        const image = {
          contentType: file.mimetype,
          size: file.size,
          img: Buffer.from(encImg, 'base64'),
        };

        servicesCollection
          .insertOne({ name, description, image })
          .then((result) => {
            fs.remove(filePath, (rmErr) => {
              if (rmErr) {
                console.error('Failed to clean up temp file:', rmErr);
              }
              return res.send(result.insertedCount > 0);
            });
          })
          .catch(() => res.status(500).send({ msg: 'Failed to save service' }));
      });
    });

    app.get('/services', (req, res) => {
      servicesCollection
        .find({})
        .limit(6)
        .toArray((findErr, documents) => {
          if (findErr) {
            return res.status(500).send({ msg: 'Failed to fetch services' });
          }
          return res.send(documents);
        });
    });

    app.get('/getService/:id', (req, res) => {
      if (!ObjectId.isValid(req.params.id)) {
        return res.status(400).send({ msg: 'Invalid service ID' });
      }
      servicesCollection
        .find({ _id: ObjectId(req.params.id) })
        .toArray((findErr, documents) => {
          if (findErr || !documents.length) {
            return res.status(404).send({ msg: 'Service not found' });
          }
          return res.send(documents[0]);
        });
    });

    app.post('/addOrder', (req, res) => {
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

      const saveOrder = (image = null) => {
        ordersCollection
          .insertOne({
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
          })
          .then((result) => res.send(result.insertedCount > 0))
          .catch(() => res.status(500).send({ msg: 'Failed to place order' }));
      };

      if (!file) {
        return saveOrder(null);
      }

      const filePath = path.join(servicesDir, path.basename(file.name));
      file.mv(filePath, (mvErr) => {
        if (mvErr) {
          console.error(mvErr);
          return res.status(500).send({ msg: 'Failed to upload image' });
        }
        const newImg = fs.readFileSync(filePath);
        const encImg = newImg.toString('base64');
        const image = {
          contentType: file.mimetype,
          size: file.size,
          img: Buffer.from(encImg, 'base64'),
        };
        fs.remove(filePath, (rmErr) => {
          if (rmErr) {
            console.error(rmErr);
          }
          return saveOrder(image);
        });
      });
    });

    app.get('/serviceList/:email', (req, res) => {
      const email = req.params.email;
      adminsCollection.find({ email }).toArray((adminErr, admins) => {
        if (adminErr) {
          return res.status(500).send({ msg: 'Failed to check admin status' });
        }
        const query = admins.length > 0 ? {} : { email };
        ordersCollection.find(query).toArray((findErr, documents) => {
          if (findErr) {
            return res.status(500).send({ msg: 'Failed to fetch orders' });
          }
          return res.send(documents);
        });
      });
    });

    app.patch('/updateOrderStatus/:id', (req, res) => {
      if (!ObjectId.isValid(req.params.id)) {
        return res.status(400).send({ msg: 'Invalid order ID' });
      }
      const { status } = req.body;
      ordersCollection
        .updateOne({ _id: ObjectId(req.params.id) }, { $set: { status } })
        .then((result) => res.send(result.modifiedCount > 0))
        .catch(() => res.status(500).send({ msg: 'Failed to update status' }));
    });

    app.post('/addReview', (req, res) => {
      const review = req.body;
      reviewsCollection
        .insertOne(review)
        .then((result) => res.send(result.insertedCount > 0))
        .catch(() => res.status(500).send({ msg: 'Failed to add review' }));
    });

    app.get('/reviews', (req, res) => {
      reviewsCollection
        .find({})
        .limit(6)
        .toArray((findErr, documents) => {
          if (findErr) {
            return res.status(500).send({ msg: 'Failed to fetch reviews' });
          }
          return res.send(documents);
        });
    });

    app.post('/addAdmin', (req, res) => {
      const admin = req.body;
      adminsCollection
        .insertOne(admin)
        .then((result) => res.send(result.insertedCount > 0))
        .catch(() => res.status(500).send({ msg: 'Failed to add admin' }));
    });

    app.post('/isAdmin', (req, res) => {
      const email = req.body.email;
      adminsCollection.find({ email }).toArray((findErr, admins) => {
        if (findErr) {
          return res.status(500).send(false);
        }
        return res.send(admins.length > 0);
      });
    });
  });
}

app.get('/', (req, res) => {
  res.send('Creative Agency Server is running');
});

const port = process.env.PORT || 5000;
app.listen(port, () => {
  console.log(`Server listening on port ${port}`);
});
